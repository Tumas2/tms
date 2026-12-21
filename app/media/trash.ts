import * as fs from 'node:fs'
import * as path from 'node:path'
import type { Database } from 'remix/data-table'

import { libraries, mediaFiles, trash } from '../data/tables.ts'
import type { Library, MediaFile, TrashEntry } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { UserError } from './images.ts'
import { startScan } from './scan.ts'
import { bump } from './versions.ts'

// Deleting original files:
// - Only in libraries where Manage › Libraries allows it (library.deletable), and only by hand,
//   after a confirm page.
// - A deleted file moves to its library's trash, <library folder>/.tms-trash/<id>/<name> (the
//   same drive, so it's instant). Scans skip folders starting with a dot.
// - The trash deletes it for good after 7 days, or with Empty trash. Undo moves it back.

export const TRASH_DAYS = 7
const TRASH_FOLDER = '.tms-trash'

export function trashDir(library: Library, entryId: string): string {
  return path.join(library.root_path, TRASH_FOLDER, entryId)
}

function inside(root: string, file: string): boolean {
  let resolved = path.resolve(file)
  return resolved.startsWith(path.resolve(root) + path.sep)
}

// Can TMS write in the folder? Checked before deleting is allowed there. Returns what's wrong.
export function checkWritable(root: string): string | null {
  let probe = path.join(root, TRASH_FOLDER, `check-${ulid()}`)
  try {
    fs.mkdirSync(path.dirname(probe), { recursive: true })
    fs.writeFileSync(probe, '')
    fs.rmSync(probe)
    return null
  } catch {
    return "TMS can't write in this folder. If TMS runs in Docker, share the folder without :ro in the setup file (compose.yaml)."
  }
}

// Moves a file's original to its library's trash. The file's row stays (marked missing): the caller
// removes the item when it's gone from TMS too.
export async function moveToTrash(db: Database, file: MediaFile, title: string): Promise<TrashEntry> {
  let library = await db.find(libraries, file.library_id)
  if (!library) throw new UserError('Its folder is no longer in Manage › Libraries.')
  if (!library.deletable) throw new UserError(`TMS may not delete files in ${library.root_path}. Allow it in Manage › Libraries.`)
  let source = path.join(library.root_path, file.relative_path)
  if (!inside(library.root_path, source)) throw new UserError('That file is outside its folder.')
  if (!fs.existsSync(source)) throw new UserError(`${file.relative_path} isn't there any more.`)
  let entry: TrashEntry = {
    id: ulid(),
    library_id: library.id,
    relative_path: file.relative_path,
    title,
    size: fs.statSync(source).size,
    deleted_at: Date.now(),
  }
  let dir = trashDir(library, entry.id)
  fs.mkdirSync(dir, { recursive: true })
  fs.renameSync(source, path.join(dir, path.basename(source)))
  await db.create(trash, entry)
  await db.update(mediaFiles, file.id, { status: 'missing' })
  bump('queue')
  return entry
}

export async function listTrash(db: Database): Promise<(TrashEntry & { library: Library | null })[]> {
  let entries = await db.findMany(trash, { orderBy: ['deleted_at', 'desc'] })
  let folders = await db.findMany(libraries)
  return entries.map((entry) => ({ ...entry, library: folders.find((l) => l.id === entry.library_id) ?? null }))
}

// Undo: back where it was. The library is scanned, so it's found again (as before, or as a new file).
export async function restoreFromTrash(db: Database, entryId: string) {
  let entry = await db.find(trash, entryId)
  if (!entry) throw new UserError("That's not in the trash any more.")
  let library = await db.find(libraries, entry.library_id)
  if (!library) throw new UserError('Its folder is no longer in Manage › Libraries.')
  let target = path.join(library.root_path, entry.relative_path)
  if (!inside(library.root_path, target)) throw new UserError('That file was outside its folder.')
  if (fs.existsSync(target)) throw new UserError(`There's already a file at ${entry.relative_path}.`)
  let dir = trashDir(library, entry.id)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(path.join(dir, path.basename(entry.relative_path)), target)
  fs.rmSync(dir, { recursive: true, force: true })
  await db.delete(trash, entry.id)
  startScan(db, library)
}

// Deletes for good: the entries given, or all.
export async function emptyTrash(db: Database, entries?: TrashEntry[]) {
  let folders = await db.findMany(libraries)
  for (let entry of entries ?? (await db.findMany(trash))) {
    let library = folders.find((l) => l.id === entry.library_id)
    if (library) fs.rmSync(trashDir(library, entry.id), { recursive: true, force: true })
    await db.delete(trash, entry.id)
  }
}

// Every hour: what has been in the trash for 7 days is deleted for good.
export function startTrashWorker(db: Database) {
  let purge = async () => {
    let old = (await db.findMany(trash)).filter((entry) => Date.now() - entry.deleted_at > TRASH_DAYS * 24 * 3600_000)
    if (old.length > 0) await emptyTrash(db, old)
  }
  setTimeout(() => void purge().catch((error) => console.error('Emptying the trash failed:', error)), 90_000)
  setInterval(() => void purge().catch((error) => console.error('Emptying the trash failed:', error)), 3600_000).unref()
}
