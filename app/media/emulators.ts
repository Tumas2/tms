import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import { dataDir } from '../data/db.ts'

// The emulators the TMS apps play games with (pinned emulators): one snapshot of
// libretro's cores for every platform, described in native/emulators.json and published as a
// GitHub release (native/tools/snapshot-emulators.py). TMS serves the manifest and the files to its
// apps on the LAN, so a device needs no internet for an emulator, and every app uses the same ones:
// their save states are tagged libretro:<core>:<snapshot> and load wherever the snapshot matches.
// The files live in <data>/emulators/<snapshot>/: fetched from the release the first time an app needs one, or put there
// by hand for a server without internet.

export interface EmulatorFile {
  file: string
  size: number
  sha256: string
  built: string | null
  // The core's own file name inside the zip (the apps install it under this name), e.g.
  // mupen64plus_next_gles3_libretro_android.so. Missing in older lists.
  library?: string | null
}

export interface EmulatorManifest {
  snapshot: string
  made: string
  release: string
  // TMS's console names → cores.
  consoles: Record<string, string>
  cores: Record<string, { name: string; authors: string; license: string; files: Record<string, EmulatorFile>; sources: Record<string, string> }>
  // RetroArch itself, where the app brings its own (Windows).
  frontends?: Record<string, { name: string; version: string; files: Record<string, EmulatorFile> }>
}

const manifestFile = fileURLToPath(new URL('../../native/emulators.json', import.meta.url))
export const emulatorsDir = path.join(dataDir, 'emulators')

let cached: EmulatorManifest | null = null

export function emulatorManifest(): EmulatorManifest | null {
  if (cached) return cached
  try {
    cached = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as EmulatorManifest
  } catch {
    cached = null
  }
  return cached
}

function knownFile(snapshot: string, file: string): EmulatorFile | null {
  let manifest = emulatorManifest()
  if (!manifest || manifest.snapshot !== snapshot) return null
  let all = [...Object.values(manifest.cores), ...Object.values(manifest.frontends ?? {})]
  return all.flatMap((entry) => Object.values(entry.files)).find((f) => f.file === file) ?? null
}

// A file of the snapshot on this server, or null (an unknown name never becomes a path).
export function emulatorFilePath(snapshot: string, file: string): string | null {
  if (!knownFile(snapshot, file)) return null
  let full = path.join(emulatorsDir, snapshot, file)
  return fs.existsSync(full) ? full : null
}

// --- Getting a file this server doesn't have yet, from the release ---

const RELEASES = process.env.TMS_EMULATORS_FROM || 'https://github.com/Tumas2/tms/releases/download'
// After it didn't work, apps aren't offered what this server lacks for a while (they fall back on the browser's emulators).
const TRY_AGAIN_AFTER = 10 * 60_000
let failedAt = 0

interface Fetching {
  part: string
  // Bytes in `part` so far.
  have: number
  size: number
  // Settles when it's whole and checked, or failed.
  done: Promise<void>
}
const fetching = new Map<string, Promise<Fetching>>()

// Whether an app can get this file here: it's on this server, or can be fetched.
export function emulatorAvailable(snapshot: string, file: string): boolean {
  return emulatorFilePath(snapshot, file) !== null || (knownFile(snapshot, file) !== null && Date.now() - failedAt > TRY_AGAIN_AFTER)
}

// Starts fetching (once, however many devices ask); comes back when the first bytes are on their way.
function fetchEmulator(snapshot: string, wanted: EmulatorFile): Promise<Fetching> {
  let running = fetching.get(wanted.file)
  if (running) return running
  let dir = path.join(emulatorsDir, snapshot)
  let part = path.join(dir, `${wanted.file}.part`)
  let started = (async (): Promise<Fetching> => {
    fs.mkdirSync(dir, { recursive: true })
    let disk = fs.statfsSync(dir)
    if (disk.bavail * disk.bsize < wanted.size + 500e6) throw new Error('not enough free space')
    let response = await fetch(`${RELEASES}/${snapshot}/${wanted.file}`, { signal: AbortSignal.timeout(30 * 60_000) })
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
    fs.writeFileSync(part, '')
    let state: Fetching = { part, have: 0, size: wanted.size, done: Promise.resolve() }
    state.done = (async () => {
      let hash = createHash('sha256')
      let out = await fs.promises.open(part, 'w')
      try {
        for await (let chunk of response.body!) {
          hash.update(chunk)
          await out.writeFile(chunk)
          state.have += chunk.length
        }
      } finally {
        await out.close()
      }
      if (hash.digest('hex') !== wanted.sha256) throw new Error('the file isn’t the right one')
      fs.renameSync(part, path.join(dir, wanted.file))
      console.log(`Emulators: got ${wanted.file}`)
    })()
    return state
  })()
  fetching.set(wanted.file, started)
  started
    .then((state) => state.done)
    .catch((error) => {
      failedAt = Date.now()
      console.error(`Emulators: couldn’t get ${wanted.file}: ${(error as Error).message}`)
      fs.rmSync(part, { force: true })
    })
    .finally(() => fetching.delete(wanted.file))
  return started
}

// The file while it's being fetched, passed on as it comes in, so a big one starts right away and shows its progress.
export async function streamEmulator(snapshot: string, file: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null> {
  let wanted = knownFile(snapshot, file)
  if (!wanted) return null
  let state = await fetchEmulator(snapshot, wanted)
  let failed = false
  let finished = false
  state.done.then(() => (finished = true), () => (failed = true))
  let handle = await fs.promises.open(state.part, 'r').catch(() => fs.promises.open(path.join(emulatorsDir, snapshot, file), 'r'))
  let sent = 0
  let body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (true) {
        let buffer = new Uint8Array(256 * 1024)
        let { bytesRead } = await handle.read(buffer, 0, buffer.length, sent)
        // The last bytes only once the whole file is checked: a wrong one never arrives complete.
        if (sent + bytesRead >= state.size && !finished && !failed) await state.done.catch(() => {})
        if (failed) {
          await handle.close()
          return controller.error(new Error('Getting the emulator failed'))
        }
        if (bytesRead > 0) {
          sent += bytesRead
          return controller.enqueue(buffer.subarray(0, bytesRead))
        }
        if (finished) {
          await handle.close()
          return controller.close()
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    },
    cancel: () => handle.close(),
  })
  return { body, size: wanted.size }
}
