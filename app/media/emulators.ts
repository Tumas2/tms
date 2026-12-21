import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

import { dataDir } from '../data/db.ts'

// The emulators the TMS apps play games with (pinned emulators): one snapshot of
// libretro's cores for every platform, described in native/emulators.json and published as a
// GitHub release (native/tools/snapshot-emulators.py). TMS serves the manifest and the files to its
// apps on the LAN, so a device needs no internet for an emulator, and every app uses the same ones:
// their save states are tagged libretro:<core>:<snapshot> and load wherever the snapshot matches.
// The files live in <data>/emulators/<snapshot>/ (copied there from the release).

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

// A file of the snapshot on this server, or null (an unknown name never becomes a path).
export function emulatorFilePath(snapshot: string, file: string): string | null {
  let manifest = emulatorManifest()
  if (!manifest || manifest.snapshot !== snapshot) return null
  let all = [...Object.values(manifest.cores), ...Object.values(manifest.frontends ?? {})]
  let known = all.some((entry) => Object.values(entry.files).some((f) => f.file === file))
  if (!known) return null
  let full = path.join(emulatorsDir, snapshot, file)
  return fs.existsSync(full) ? full : null
}
