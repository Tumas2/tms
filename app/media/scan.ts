import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { notify } from '../data/notifications.ts'
import { gameLibraries, libraries, mediaFiles, mediaItems, movieInfo, tracks } from '../data/tables.ts'
import type { Library, LibraryType } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { readCueChapters } from './cue.ts'
import { folderVisible } from './folders.ts'
import { startGameScan } from './game-scan.ts'
import { wakeLookup } from './lookup.ts'
import { probe } from './probe.ts'
import { bump } from './versions.ts'

const VIDEO = ['.mkv', '.mp4', '.m4v', '.avi', '.webm', '.mov', '.wmv', '.ts', '.m2ts', '.mpg', '.mpeg', '.vob']
const AUDIO = ['.mp3', '.m4a', '.m4b', '.aac', '.flac', '.ogg', '.opus', '.wav']

const extensionsFor: Record<LibraryType, string[]> = {
  movies: VIDEO,
  shows: VIDEO,
  anime: VIDEO,
  youtube: VIDEO,
  podcasts: AUDIO,
  audiobooks: AUDIO,
}

const itemTypeFor = {
  movies: 'movie',
  shows: 'episode',
  anime: 'episode',
  youtube: 'youtube',
  podcasts: 'podcast',
  audiobooks: 'audiobook',
} as const

export interface ScanStatus {
  running: boolean
  found: number
  added: number
  // Files in the database that weren't found, and ones that came back.
  missing: number
  returned: number
  failed: string[]
  finishedAt: number | null
}

// In-memory status per library, shown on the Libraries page.
const statuses = new Map<string, ScanStatus>()

export function getAllScanStatuses(): Record<string, ScanStatus> {
  return Object.fromEntries(statuses)
}

export function getScanStatus(libraryId: string): ScanStatus | undefined {
  return statuses.get(libraryId)
}

// For other scans that show on the Libraries page (games, see game-scan.ts): a fresh status, or
// null when that folder is already being scanned.
export function beginScanStatus(id: string): ScanStatus | null {
  if (statuses.get(id)?.running) return null
  let status: ScanStatus = { running: true, found: 0, added: 0, missing: 0, returned: 0, failed: [], finishedAt: null }
  statuses.set(id, status)
  bump('scans')
  return status
}

export function endScanStatus(status: ScanStatus) {
  status.running = false
  status.finishedAt = Date.now()
  bump('scans')
}

// Starts a scan in the background. New files are added; existing rows keep their data,
// but are marked missing when their file is gone (and ok again when it's back).
// A file changed this recently may still be copying in: the automatic scan leaves it for its next round.
const SETTLE = 2 * 60 * 1000
// The automatic scan, so files put in don't wait for someone to press Scan: every folder now and then, like music
// (music-scan.ts). New files land in New files as with Scan, and the bell says so.
const RESCAN_EVERY = 15 * 60 * 1000

export function startScanWorker(db: Database) {
  let scanAll = async () => {
    for (let library of await db.findMany(libraries)) {
      // A drive that isn't plugged in: left alone until it's back.
      if (await folderVisible(library.root_path)) startScan(db, library, { settledOnly: true })
    }
    for (let library of await db.findMany(gameLibraries)) if (await folderVisible(library.root_path)) startGameScan(db, library)
  }
  setTimeout(() => void scanAll().catch(() => {}), 60_000)
  setInterval(() => void scanAll().catch(() => {}), RESCAN_EVERY)
}

export function startScan(db: Database, library: Library, options: { settledOnly?: boolean } = {}) {
  let current = statuses.get(library.id)
  if (current?.running) return
  let status: ScanStatus = { running: true, found: 0, added: 0, missing: 0, returned: 0, failed: [], finishedAt: null }
  statuses.set(library.id, status)
  bump('scans')

  scan(db, library, status, options.settledOnly ?? false)
    .catch((error) => {
      console.error(`Scan of ${library.root_path} failed:`, error)
      status.failed.push(String(error))
    })
    .finally(async () => {
      status.running = false
      status.finishedAt = Date.now()
      bump('scans')
      if (status.added > 0) {
        // New files are looked up online (when that's on), so New files arrives filled in.
        wakeLookup()
        await notify(db, { kind: 'scan', title: library.root_path, count: status.added, libraryType: library.type })
      }
    })
}

async function scan(db: Database, library: Library, status: ScanStatus, settledOnly: boolean) {
  let extensions = extensionsFor[library.type]
  let files = await walk(library.root_path, extensions)
  status.found = files.length

  let known = await db.query(mediaFiles).where({ library_id: library.id }).all()
  let existing = new Set(known.map((f) => f.relative_path))
  let todo = files.filter((file) => !existing.has(path.relative(library.root_path, file)))
  if (settledOnly) {
    let now = Date.now()
    let settled = await Promise.all(todo.map(async (file) => now - ((await fs.stat(file).catch(() => null))?.mtimeMs ?? now) > SETTLE))
    todo = todo.filter((_, i) => settled[i])
  }

  // Missing files. When nothing at all is found, the drive is probably not mounted properly,
  // so nothing is marked missing.
  let onDisk = new Set(files.map((file) => path.relative(library.root_path, file)))
  if (files.length > 0) {
    await db.transaction(async (tx) => {
      for (let file of known) {
        let status_ = onDisk.has(file.relative_path) ? 'ok' : 'missing'
        if (status_ === file.status) continue
        await tx.update(mediaFiles, file.id, { status: status_ })
        if (status_ === 'missing') status.missing++
        else status.returned++
      }
    })
  } else if (known.length > 0) {
    status.failed.push('No media files found in the folder, so nothing was marked missing. Is the drive connected?')
  }

  // Audiobooks: files that belong to the same book become one item (see bookKey).
  let jobs: { file: string; itemId: string | null }[] = todo.map((file) => ({ file, itemId: null }))
  let newBooks: string[] = []
  if (library.type === 'audiobooks') {
    jobs = []
    let groups = Map.groupBy(todo, (file) => bookKey(path.relative(library.root_path, file)))
    for (let [key, groupFiles] of groups) {
      // A book that's already known (all its files in one item) gets the new files too.
      let owners = new Set(known.filter((f) => bookKey(f.relative_path) === key).map((f) => f.item_id))
      let itemId = owners.size === 1 ? [...owners][0] : null
      if (!itemId) {
        itemId = await createItem(db, library, path.basename(key))
        newBooks.push(itemId)
      }
      for (let file of groupFiles) jobs.push({ file, itemId })
    }
  }

  // A few ffprobe processes at a time, low priority for the rest of the server.
  let queue = [...jobs]
  let workers = Array.from({ length: 3 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try {
        await addFile(db, library, job.file, job.itemId)
        status.added++
      } catch (error) {
        status.failed.push(`${path.relative(library.root_path, job.file)}: ${(error as Error).message}`)
      }
    }
  })
  await Promise.all(workers)

  // Books whose files all failed to read are removed again.
  for (let itemId of newBooks) {
    if ((await db.query(mediaFiles).where({ item_id: itemId }).count()) === 0) await db.delete(mediaItems, itemId)
  }
}

// Which book an audiobook file belongs to: the folder it's in, so a folder of chapters is one book.
// Disc folders (CD1, Disc 2, ...) count as their parent folder. Files directly in the library folder
// are each a book of their own. Books can be merged or split in Manage > New files.
export function bookKey(relativePath: string): string {
  let dir = path.dirname(relativePath)
  if (dir === '.') return relativePath
  if (/^(cd|dis[ck])[\s._-]*\d+$/i.test(path.basename(dir)) && path.dirname(dir) !== '.') dir = path.dirname(dir)
  return dir
}

async function createItem(db: Database, library: Library, title: string): Promise<string> {
  let now = Date.now()
  let itemId = ulid(now)
  await db.create(mediaItems, {
    id: itemId,
    type: itemTypeFor[library.type],
    // The title starts as the file (or folder) name, exactly as is. It's edited in Manage > New files.
    title,
    description: null,
    cover: null,
    // New items stay out of the browse pages until imported.
    reviewed: false,
    created_at: now,
    updated_at: now,
  })
  return itemId
}

// Adds one file. Without an item id, the file gets a new item of its own.
async function addFile(db: Database, library: Library, file: string, existingItemId: string | null) {
  let relativePath = path.relative(library.root_path, file)
  let [info, stat, cue] = await Promise.all([probe(file), fs.stat(file), readCueChapters(file)])
  let now = Date.now()
  let itemId = existingItemId ?? ulid(now)
  let fileId = ulid(now)
  let itemType = itemTypeFor[library.type]
  // A .cue sheet usually has better chapter names than the file itself.
  let chapters = cue ?? info.chapters

  await db.transaction(async (tx) => {
    if (!existingItemId) {
      await tx.create(mediaItems, {
        id: itemId,
        type: itemType,
        // The title starts as the file name, exactly as is. It's edited in Manage > New files.
        title: path.basename(file),
        description: null,
        cover: null,
        // New items stay out of the browse pages until imported.
        reviewed: false,
        created_at: now,
        updated_at: now,
      })
      if (itemType === 'movie') await tx.create(movieInfo, { item_id: itemId, year: null })
    }
    await tx.create(mediaFiles, {
      id: fileId,
      item_id: itemId,
      library_id: library.id,
      relative_path: relativePath,
      format: info.format,
      size: stat.size,
      duration: info.duration,
      status: 'ok',
      created_at: now,
      process_status: 'none',
      process_priority: 0,
      queued_at: null,
      processed_at: null,
      process_error: null,
      output_dir: null,
      chapters: chapters.length ? JSON.stringify(chapters) : null,
      tags: Object.keys(info.tags).length ? JSON.stringify(info.tags) : null,
    })
    for (let track of info.tracks) {
      await tx.create(tracks, {
        id: ulid(now),
        file_id: fileId,
        stream_index: track.index,
        kind: track.kind,
        codec: track.codec,
        details: JSON.stringify(track.details),
        raw_language: track.language,
        raw_title: track.title,
        language: track.language,
        name: track.title,
        selected: true,
        output_path: null,
      })
    }
  })
}

// yt-dlp downloads picture and sound separately (e.g. "Title.f251.webm") and merges them into one file.
// When the merge never happened, these single-stream pieces are left behind; they aren't media.
function isLeftover(name: string): boolean {
  return /\.f\d+(-\d+)?\.(webm|mp4|m4a)$/i.test(name)
}

async function walk(dir: string, extensions: string[]): Promise<string[]> {
  let found: string[] = []
  let entries = await fs.readdir(dir, { withFileTypes: true })
  for (let entry of entries) {
    if (entry.name.startsWith('.')) continue
    let full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...(await walk(full, extensions)))
    } else if (entry.isFile() && extensions.includes(path.extname(entry.name).toLowerCase()) && !isLeftover(entry.name)) {
      found.push(full)
    }
  }
  return found.sort()
}
