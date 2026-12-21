import * as fs from 'node:fs'
import * as path from 'node:path'
import { inList, isNull } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { musicLibraries, songs, songTrash } from '../data/tables.ts'
import type { MusicLibrary, Song, SongTrashEntry, User } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { UserError } from './images.ts'
import { checkWritable, TRASH_DAYS } from './trash.ts'
import { bump } from './versions.ts'

// Deleting songs:
// - Only from Manage › Music › Delete songs (search, tick, confirm), never from a song's menu.
// - A deleted song's file moves to the music folder's trash, <folder>/.tms-trash/<id>/<name>, for 7 days, like
//   the other libraries' trash (app/media/trash.ts); Manage › Trash puts it back. The song's row stays meanwhile
//   (missing), so its playlists and plays come back with it.
// - The music folder keeps a list of deleted songs, .tms-deleted-songs.json, for a sync next to TMS (e.g. to a cloud copy):
//   it doesn't copy those songs back, and deletes them there when their 7 days are up. Only a delete made here
//   is ever on it; a file that's just missing never is. Put back takes a song off it.

const TRASH_FOLDER = '.tms-trash'
export const DELETED_LIST = '.tms-deleted-songs.json'
const DAY = 24 * 3600_000

function trashDir(library: MusicLibrary, entryId: string): string {
  return path.join(library.root_path, TRASH_FOLDER, entryId)
}

function inside(root: string, file: string): boolean {
  return path.resolve(file).startsWith(path.resolve(root) + path.sep)
}

// The songs waiting in the trash (not yet gone for good).
export async function listSongTrash(db: Database): Promise<(SongTrashEntry & { library: MusicLibrary | null })[]> {
  let entries = await db.findMany(songTrash, { where: isNull(songTrash.gone_at), orderBy: ['deleted_at', 'desc'] })
  let folders = await db.findMany(musicLibraries)
  return entries.map((entry) => ({ ...entry, library: folders.find((l) => l.id === entry.library_id) ?? null }))
}

// Ids of songs in the trash, so they don't show (playlists) and aren't taken for another file (the scan).
export async function trashedSongIds(db: Database): Promise<Set<string>> {
  let rows = await db.findMany(songTrash, { where: isNull(songTrash.gone_at) })
  return new Set(rows.flatMap((row) => (row.song_id ? [row.song_id] : [])))
}

// Moves songs' files to the trash. Songs that can't be deleted are skipped; returns how many were and why the
// others weren't.
export async function deleteSongs(db: Database, songIds: string[], user: User | null): Promise<{ deleted: number; problems: string[] }> {
  let rows = songIds.length ? await db.findMany(songs, { where: inList(songs.id, songIds) }) : []
  let folders = await db.findMany(musicLibraries)
  let problems: string[] = []
  let touched = new Set<MusicLibrary>()
  let deleted = 0
  for (let song of rows) {
    try {
      let library = folders.find((l) => l.id === song.library_id)
      if (!library) throw new UserError('Its music folder is no longer in Manage › Libraries.')
      await moveSongToTrash(db, song, library, user)
      touched.add(library)
      deleted++
    } catch (error) {
      if (!(error instanceof UserError)) throw error
      problems.push(`${song.title}: ${error.message}`)
    }
  }
  for (let library of touched) await writeDeletedList(db, library)
  if (deleted > 0) bump('scans')
  return { deleted, problems }
}

async function moveSongToTrash(db: Database, song: Song, library: MusicLibrary, user: User | null) {
  let source = path.join(library.root_path, song.relative_path)
  if (!inside(library.root_path, source)) throw new UserError('That file is outside its folder.')
  if (song.status !== 'ok' || !fs.existsSync(source)) throw new UserError("Its file isn't in the music folder any more.")
  let problem = checkWritable(library.root_path)
  if (problem) throw new UserError(problem)
  let entry: SongTrashEntry = {
    id: ulid(),
    song_id: song.id,
    library_id: library.id,
    relative_path: song.relative_path,
    title: song.title,
    artist: song.artist,
    size: fs.statSync(source).size,
    deleted_by: user?.id ?? null,
    deleted_at: Date.now(),
    gone_at: null,
  }
  let dir = trashDir(library, entry.id)
  fs.mkdirSync(dir, { recursive: true })
  fs.renameSync(source, path.join(dir, path.basename(source)))
  await db.create(songTrash, entry)
  await db.update(songs, song.id, { status: 'missing', updated_at: Date.now() })
}

// Put back: the file goes back where it was, and the song with it (its playlists and plays were kept).
export async function restoreSong(db: Database, entryId: string) {
  let entry = await db.find(songTrash, entryId)
  if (!entry || entry.gone_at) throw new UserError("That's not in the trash any more.")
  let library = await db.find(musicLibraries, entry.library_id)
  if (!library) throw new UserError('Its music folder is no longer in Manage › Libraries.')
  let target = path.join(library.root_path, entry.relative_path)
  if (!inside(library.root_path, target)) throw new UserError('That file was outside its folder.')
  if (fs.existsSync(target)) throw new UserError(`There's already a file at ${entry.relative_path}.`)
  let dir = trashDir(library, entry.id)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(path.join(dir, path.basename(entry.relative_path)), target)
  fs.rmSync(dir, { recursive: true, force: true })
  await db.delete(songTrash, entry.id)
  let song = entry.song_id ? await db.find(songs, entry.song_id) : null
  // Where the file is again (another song may have been put at its place meanwhile: then the scan sorts it out).
  if (song && song.relative_path === entry.relative_path) await db.update(songs, song.id, { status: 'ok', updated_at: Date.now() })
  await writeDeletedList(db, library)
  bump('scans')
}

// Deletes for good: the entries given, or every song in the trash. The rows stay (gone_at) for the deleted-songs list.
export async function purgeSongTrash(db: Database, entries?: SongTrashEntry[]) {
  let folders = await db.findMany(musicLibraries)
  let touched = new Set<MusicLibrary>()
  for (let entry of entries ?? (await db.findMany(songTrash, { where: isNull(songTrash.gone_at) }))) {
    let library = folders.find((l) => l.id === entry.library_id)
    if (library) {
      fs.rmSync(trashDir(library, entry.id), { recursive: true, force: true })
      touched.add(library)
    }
    await db.update(songTrash, entry.id, { gone_at: Date.now(), song_id: null })
    // The song goes too, and with it its playlist entries and plays.
    let song = entry.song_id ? await db.find(songs, entry.song_id) : null
    if (song && song.status === 'missing') await db.delete(songs, song.id)
  }
  for (let library of touched) await writeDeletedList(db, library)
}

// The deleted-songs list in the music folder, for a sync next to TMS (see the top of this file). Written again on
// every change; a folder TMS can't write in gets none.
export async function writeDeletedList(db: Database, library: MusicLibrary) {
  let rows = await db.findMany(songTrash, { where: { library_id: library.id }, orderBy: ['deleted_at', 'asc'] })
  let list = {
    about:
      'Songs deleted in TMS (Manage › Music › Delete songs). A sync should not copy these back, and may delete them elsewhere once gone_at is set (the 7 days in the trash were up). Paths are inside this folder. Put back removes a song from the list.',
    songs: rows.map((row) => ({
      path: row.relative_path.split(path.sep).join('/'),
      title: row.title,
      artist: row.artist,
      deleted_at: new Date(row.deleted_at).toISOString(),
      gone_at: row.gone_at ? new Date(row.gone_at).toISOString() : null,
    })),
  }
  let file = path.join(library.root_path, DELETED_LIST)
  try {
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(list, null, 1)}\n`)
    fs.renameSync(`${file}.tmp`, file)
  } catch (error) {
    console.error(`Writing ${file} failed:`, error)
  }
}

// Every hour (with the other trash, app/media/trash.ts): songs 7 days in the trash are deleted for good.
export function startSongTrashWorker(db: Database) {
  let purge = async () => {
    let old = (await db.findMany(songTrash, { where: isNull(songTrash.gone_at) })).filter((entry) => Date.now() - entry.deleted_at > TRASH_DAYS * DAY)
    if (old.length > 0) await purgeSongTrash(db, old)
  }
  let run = () => void purge().catch((error) => console.error('Emptying the music trash failed:', error))
  setTimeout(run, 95_000)
  setInterval(run, 3600_000).unref()
}
