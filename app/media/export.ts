import * as fs from 'node:fs'
import * as path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { loadExportRows } from '../data/export-rows.ts'
import type { ExportRows } from '../data/export-rows.ts'
import { loadServerInfo } from '../data/server-info.ts'
import { libraries, mediaFiles, mediaItems } from '../data/tables.ts'
import type { LibraryType, MediaFile } from '../data/tables.ts'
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

// What one file brings: [from, to inside the export] pairs.
function fileCopies(file: MediaFile, root: string, folder: string, videos: ExportVideos, sdr: boolean): [string, string][] {
  let copies: [string, string][] = []
  if (videos !== 'prepared') copies.push([path.join(root, file.relative_path), path.join(folder, file.relative_path)])
  if (videos !== 'originals' && file.output_dir) {
    let to = path.join(folder, PREPARED_FOLDER, file.id)
    for (let name of filesIn(file.output_dir)) copies.push([path.join(file.output_dir, name), path.join(to, name)])
    if (sdr) for (let name of filesIn(path.join(file.output_dir, 'sdr'))) copies.push([path.join(file.output_dir, 'sdr', name), path.join(to, 'sdr', name)])
  }
  return copies
}

// How big each item comes out, for Manage › Export: { itemId: bytes }.
export async function exportSizes(db: Database, itemIds: string[], videos: ExportVideos, sdr: boolean): Promise<Record<string, number>> {
  let sizes: Record<string, number> = {}
  if (itemIds.length === 0) return sizes
  let roots = new Map((await db.findMany(libraries)).map((library) => [library.id, library.root_path]))
  for (let file of await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, itemIds) })) {
    let bytes = fileCopies(file, roots.get(file.library_id) ?? '', '', videos, sdr).reduce((sum, [from]) => sum + sizeOf(from), 0)
    sizes[file.item_id] = (sizes[file.item_id] ?? 0) + bytes
  }
  return sizes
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
export async function startExport(db: Database, request: { itemIds: string[]; videos: ExportVideos; sdr: boolean; drive: string }): Promise<ExportJob> {
  if (job?.status === 'copying') throw new Error('An export is running already.')
  let items = request.itemIds.length ? await db.findMany(mediaItems, { where: inList(mediaItems.id, request.itemIds) }) : []
  let files = items.length ? await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, items.map((item) => item.id)) }) : []
  let libs = new Map((await db.findMany(libraries)).map((library) => [library.id, library]))
  // Only movies and episodes, prepared ones when the prepared versions go.
  let wanted = items.filter((item) => {
    if (item.type !== 'movie' && item.type !== 'episode') return false
    let mine = files.filter((file) => file.item_id === item.id)
    return mine.length > 0 && mine.every((file) => KIND_FOLDERS[libs.get(file.library_id)?.type ?? 'movies']) && (request.videos === 'originals' || mine.some((file) => file.process_status === 'done'))
  })
  if (wanted.length === 0) throw new Error('Nothing to export: pick prepared movies or episodes.')

  let server = await loadServerInfo(db)
  let folder = path.join(request.drive, EXPORT_FOLDER, exportName(server.name, new Date()))
  let plan: { item: ExportItem; copies: [string, string][] }[] = []
  for (let item of wanted) {
    let copies: [string, string][] = []
    let kind: LibraryType = 'movies'
    for (let file of files.filter((f) => f.item_id === item.id)) {
      let library = libs.get(file.library_id)
      kind = library?.type ?? 'movies'
      copies.push(...fileCopies(file, library?.root_path ?? '', path.join(folder, KIND_FOLDERS[kind]!), request.videos, request.sdr))
    }
    let bytes = copies.reduce((sum, [from]) => sum + sizeOf(from), 0)
    plan.push({ item: { id: item.id, type: item.type as ExportItem['type'], title: item.title, kind, bytes }, copies })
  }
  let rows = await loadExportRows(db, wanted.map((item) => item.id))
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
        videos: request.videos,
        sdr: request.sdr,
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
