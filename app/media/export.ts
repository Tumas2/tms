import * as fs from 'node:fs'
import * as path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { loadExportRows } from '../data/export-rows.ts'
import type { ExportRows } from '../data/export-rows.ts'
import { loadServerInfo } from '../data/server-info.ts'
import { libraries, mediaFiles, mediaItems, sdrVersions, smallVersions, tracks } from '../data/tables.ts'
import type { LibraryType, MediaFile, Track } from '../data/tables.ts'
import { mainVersion, pickVersions } from '../ui/public/export-versions.ts'
import type { ExportColour, ExportSize, FileBytes, FileVersions, VersionKey } from '../ui/public/export-versions.ts'
import { FULL_HD_BOX, preparedHeight, SDR_FOLDER, sizeInside, SMALL_BOX, SMALL_FOLDER } from '../data/video-size.ts'
import { isHdr } from './process.ts'
import { ulid } from '../data/ulid.ts'
import { imagesDir } from './images.ts'
import { PREPARED_FOLDER } from './prepared-place.ts'

// Export to a USB drive. An export is a folder
// on the drive, "TMS export/<server> <date>", laid out like libraries, so another TMS can import it or use it where it
// is ("keep them on this drive"): one folder per kind (Movies, TV shows) with the originals at their paths in the
// library and the prepared versions in its hidden .tms-prepared folder, the pictures in .tms-images, and
// tms-export.json, written last: what's in it and the rows that describe it. A folder without that file is an export
// that didn't finish, and is never offered for import.

export const EXPORT_FOLDER = 'TMS export'
export const MANIFEST = 'tms-export.json'
const IMAGES = '.tms-images'

export type ExportVideos = 'prepared' | 'originals' | 'both'

// The folder each kind of library goes in.
export const KIND_FOLDERS: Partial<Record<LibraryType, string>> = { movies: 'Movies', shows: 'TV shows', anime: 'Anime' }

export interface ExportItem {
  id: string
  type: 'movie' | 'episode'
  title: string
  // The kind of library it came from (and goes to).
  kind: LibraryType
  bytes: number
}

export interface ExportManifest {
  kind: 'tms-export'
  version: 1
  id: string
  server: { id: string; name: string }
  createdAt: number
  videos: ExportVideos
  sdr: boolean
  items: ExportItem[]
  rows: ExportRows
}

export interface ExportJob {
  id: string
  status: 'copying' | 'done' | 'failed' | 'stopped'
  folder: string
  drive: string
  bytesTotal: number
  bytesDone: number
  current: string | null
  done: string[]
  items: number
  startedAt: number
  finishedAt: number | null
  error: string | null
}

let job: ExportJob | null = null
let stopJob: AbortController | null = null

export function exportStatus(): ExportJob | null {
  return job
}

export function stopExport() {
  stopJob?.abort()
}

function filesIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
  } catch {
    return []
  }
}

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

// What each file has: its versions (for picking) and their sizes.
export async function versionInfo(db: Database, files: MediaFile[]): Promise<Map<string, { v: FileVersions; b: FileBytes }>> {
  let libs = new Map((await db.findMany(libraries)).map((library) => [library.id, library]))
  let small = new Set((await db.findMany(smallVersions, { where: { status: 'done' } })).map((row) => row.file_id))
  let sdr = new Set((await db.findMany(sdrVersions, { where: { status: 'done' } })).map((row) => row.file_id))
  let videos = new Map<string, Track>()
  if (files.length) {
    for (let track of await db.findMany(tracks, { where: inList(tracks.file_id, files.map((file) => file.id)) })) {
      if (track.kind === 'video' && track.selected) videos.set(track.file_id, track)
    }
  }
  let folderBytes = (dir: string) => filesIn(dir).reduce((sum, name) => sum + sizeOf(path.join(dir, name)), 0)
  let info = new Map<string, { v: FileVersions; b: FileBytes }>()
  for (let file of files) {
    let video = videos.get(file.id)
    let prepared = file.process_status === 'done' && Boolean(file.output_dir)
    let hdr = Boolean(video && isHdr(video) && libs.get(file.library_id)?.colours !== 'sdr')
    let height = file.output_height ?? (video ? preparedHeight(video, false) : null)
    let dir = file.output_dir ?? ''
    info.set(file.id, {
      v: {
        full: prepared ? { height, hdr } : null,
        p720: prepared && small.has(file.id) ? { hdr } : null,
        sdr: prepared && sdr.has(file.id),
      },
      b: {
        full: prepared ? folderBytes(dir) : 0,
        p720: prepared ? folderBytes(path.join(dir, SMALL_FOLDER)) : 0,
        sdr: prepared ? folderBytes(path.join(dir, SDR_FOLDER)) : 0,
        original: file.status === 'ok' ? Number(file.size ?? 0) : 0,
      },
    })
  }
  return info
}

const VERSION_FOLDER: Record<VersionKey, string> = { full: '', '720p': SMALL_FOLDER, sdr: SDR_FOLDER }

// What one file brings: [from, to inside the export] pairs. The main version goes at the top of its prepared folder
// (the full one, else the biggest taken), the others in their own folders, as on the server; subtitles always.
function fileCopies(file: MediaFile, root: string, folder: string, originals: boolean, keys: VersionKey[]): [string, string][] {
  let copies: [string, string][] = []
  if (originals) copies.push([path.join(root, file.relative_path), path.join(folder, file.relative_path)])
  let main = mainVersion(keys)
  if (main && file.output_dir) {
    let to = path.join(folder, PREPARED_FOLDER, file.id)
    for (let key of keys) {
      let from = path.join(file.output_dir, VERSION_FOLDER[key])
      let into = key === main ? to : path.join(to, VERSION_FOLDER[key])
      for (let name of filesIn(from)) {
        if (key === 'full' || !name.endsWith('.vtt')) copies.push([path.join(from, name), path.join(into, name)])
      }
    }
    if (main !== 'full') {
      for (let name of filesIn(file.output_dir).filter((n) => n.endsWith('.vtt') || n.endsWith('.ass'))) copies.push([path.join(file.output_dir, name), path.join(to, name)])
    }
  }
  return copies
}

function exportName(server: string, at: Date): string {
  let pad = (n: number) => String(n).padStart(2, '0')
  let date = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}.${pad(at.getMinutes())}`
  return `${server.replace(/[/\\:*?"<>|]/g, '-').trim() || 'TMS'} ${date}`
}

async function copyFile(from: string, to: string, signal: AbortSignal, onBytes: (n: number) => void) {
  await fs.promises.mkdir(path.dirname(to), { recursive: true })
  let counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      onBytes(chunk.length)
      done(null, chunk)
    },
  })
  await pipeline(fs.createReadStream(from), counter, fs.createWriteStream(`${to}.part`), { signal })
  await fs.promises.rename(`${to}.part`, to)
}

// Starts copying to `drive` (a folder from Manage › Export's list). One export at a time.
export interface ExportRequest {
  itemIds: string[]
  // The prepared versions to take (none: no prepared versions), and the originals or not.
  sizes: ExportSize[]
  colours: ExportColour[]
  originals: boolean
  drive: string
}

export async function startExport(db: Database, request: ExportRequest): Promise<ExportJob> {
  if (job?.status === 'copying') throw new Error('An export is running already.')
  let items = request.itemIds.length ? await db.findMany(mediaItems, { where: inList(mediaItems.id, request.itemIds) }) : []
  let files = items.length ? await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, items.map((item) => item.id)) }) : []
  let libs = new Map((await db.findMany(libraries)).map((library) => [library.id, library]))
  let colours = request.colours.length > 0 ? request.colours : (['hdr', 'sdr'] as ExportColour[])
  let info = await versionInfo(db, files)
  let keysOf = (file: MediaFile) => (info.get(file.id) ? pickVersions(info.get(file.id)!.v, request.sizes, colours).keys : [])
  // Only movies and episodes, with something to take.
  let wanted = items.filter((item) => {
    if (item.type !== 'movie' && item.type !== 'episode') return false
    let mine = files.filter((file) => file.item_id === item.id)
    return mine.length > 0 && mine.every((file) => KIND_FOLDERS[libs.get(file.library_id)?.type ?? 'movies']) && (request.originals || mine.some((file) => keysOf(file).length > 0))
  })
  if (wanted.length === 0) throw new Error('Nothing to export: none of these has the versions picked.')

  let server = await loadServerInfo(db)
  let folder = path.join(request.drive, EXPORT_FOLDER, exportName(server.name, new Date()))
  let plan: { item: ExportItem; copies: [string, string][] }[] = []
  for (let item of wanted) {
    let copies: [string, string][] = []
    let kind: LibraryType = 'movies'
    for (let file of files.filter((f) => f.item_id === item.id)) {
      let library = libs.get(file.library_id)
      kind = library?.type ?? 'movies'
      copies.push(...fileCopies(file, library?.root_path ?? '', path.join(folder, KIND_FOLDERS[kind]!), request.originals, keysOf(file)))
    }
    let bytes = copies.reduce((sum, [from]) => sum + sizeOf(from), 0)
    plan.push({ item: { id: item.id, type: item.type as ExportItem['type'], title: item.title, kind, bytes }, copies })
  }
  let rows = await loadExportRows(db, wanted.map((item) => item.id))
  // A file whose main version on the other TMS isn't the full one: its rows say what it is now (size, colours), so the
  // other TMS labels it right; SDR copies and 720p copies that come along are written as made there.
  for (let row of rows.media_file ?? []) {
    let file = files.find((f) => f.id === row.id)
    let main = file ? mainVersion(keysOf(file)) : null
    if (!file || !main || main === 'full') continue
    let v = info.get(file.id)!.v
    let video = (rows.track ?? []).find((t) => t.file_id === file.id && t.kind === 'video' && t.selected) as unknown as Track | undefined
    let box = main === '720p' ? SMALL_BOX : FULL_HD_BOX
    let size = video ? sizeInside(video, box) : null
    row.output_height = size?.height ?? (main === '720p' ? 720 : Math.min(v.full?.height ?? 1080, 1080))
    let sdr = main === 'sdr' || !v.full?.hdr
    if (video) {
      let details = JSON.parse(String((video as { details?: unknown }).details ?? '{}')) as Record<string, unknown>
      if (size) Object.assign(details, size)
      if (sdr) Object.assign(details, { pix_fmt: 'yuv420p', color_transfer: 'bt709' })
      ;(video as unknown as Record<string, unknown>).details = JSON.stringify(details)
    }
  }
  rows.sdr_version = (rows.sdr_version ?? []).filter((row) => {
    let file = files.find((f) => f.id === row.file_id)
    let keys = file ? keysOf(file) : []
    return keys.includes('sdr') && mainVersion(keys) !== 'sdr'
  })
  let imageCopies: [string, string][] = (rows.image ?? []).flatMap((image) => filesIn(path.join(imagesDir, String(image.id))).map((name): [string, string] => [path.join(imagesDir, String(image.id), name), path.join(folder, IMAGES, String(image.id), name)]))

  let total = plan.reduce((sum, step) => sum + step.item.bytes, 0) + imageCopies.reduce((sum, [from]) => sum + sizeOf(from), 0)
  let free = (() => {
    try {
      let stats = fs.statfsSync(request.drive)
      return stats.bavail * stats.bsize
    } catch {
      return 0
    }
  })()
  if (free < total + 100e6) throw new Error(`Not enough room on the drive: needs ${Math.ceil(total / 1e9)} GB, ${Math.floor(free / 1e9)} GB free.`)

  let id = ulid()
  job = { id, status: 'copying', folder, drive: request.drive, bytesTotal: total, bytesDone: 0, current: null, done: [], items: plan.length, startedAt: Date.now(), finishedAt: null, error: null }
  let controller = new AbortController()
  stopJob = controller
  let running = job
  void (async () => {
    try {
      for (let step of plan) {
        running.current = step.item.title
        for (let [from, to] of step.copies) {
          if (!fs.existsSync(from)) continue
          await copyFile(from, to, controller.signal, (n) => (running.bytesDone += n))
        }
        running.done.push(step.item.title)
      }
      running.current = null
      for (let [from, to] of imageCopies) await copyFile(from, to, controller.signal, (n) => (running.bytesDone += n))
      let manifest: ExportManifest = {
        kind: 'tms-export',
        version: 1,
        id,
        server: { id: server.id, name: server.name },
        createdAt: Date.now(),
        videos: request.originals ? (request.sizes.length ? 'both' : 'originals') : 'prepared',
        sdr: request.sizes.length > 0 && colours.includes('sdr'),
        items: plan.map((step) => step.item),
        rows,
      }
      // Written last, then flushed: only a finished export has it.
      let text = JSON.stringify(manifest)
      let handle = await fs.promises.open(path.join(folder, `${MANIFEST}.part`), 'w')
      await handle.writeFile(text)
      await handle.sync()
      await handle.close()
      await fs.promises.rename(path.join(folder, `${MANIFEST}.part`), path.join(folder, MANIFEST))
      running.status = 'done'
    } catch (error) {
      running.status = controller.signal.aborted ? 'stopped' : 'failed'
      running.error = controller.signal.aborted ? null : (error as Error).message
      // Stopped or failed: what was copied goes again, so the drive isn't left with half an export.
      await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {})
    } finally {
      running.finishedAt = Date.now()
      if (stopJob === controller) stopJob = null
    }
  })()
  return job
}

// The finished exports in a drive's "TMS export" folder.
export async function exportsOn(drive: string): Promise<{ folder: string; manifest: ExportManifest }[]> {
  let base = path.join(drive, EXPORT_FOLDER)
  let found: { folder: string; manifest: ExportManifest }[] = []
  for (let name of await fs.promises.readdir(base).catch(() => [] as string[])) {
    let folder = path.join(base, name)
    try {
      let manifest = JSON.parse(await fs.promises.readFile(path.join(folder, MANIFEST), 'utf8')) as ExportManifest
      if (manifest.kind === 'tms-export' && manifest.version === 1) found.push({ folder, manifest })
    } catch {
      // Not an export, or one that didn't finish.
    }
  }
  return found.sort((a, b) => b.manifest.createdAt - a.manifest.createdAt)
}
