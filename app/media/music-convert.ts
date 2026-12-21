import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { promisify } from 'node:util'
import type { Database } from 'remix/data-table'

import { musicLibraries, songs, songTrash } from '../data/tables.ts'
import type { MusicLibrary, Song, SongTrashEntry, User } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { UserError } from './images.ts'
import { canHoldCover, convertedPath, coversDir, rereadSong } from './music-scan.ts'
import { writeDeletedList } from './music-trash.ts'
import { checkWritable } from './trash.ts'
import { bump } from './versions.ts'

const execFileAsync = promisify(execFile)

// Converting old formats (a choice, never automatic). Files that can't hold a
// cover (WMA) become M4A (AAC 256 kb/s: sounds the same, about as big) or FLAC (loses nothing, about four times as
// big), with their info and TMS's cover inside. The song keeps its id (playlists, plays). The old file goes to the
// music folder's trash for 7 days. The music folder's .tms-converted-songs.json lists each conversion (from, to), for a
// sync next to TMS: the new file goes up to the cloud copy and the old one is deleted there.

export const CONVERTED_LIST = '.tms-converted-songs.json'
export type ConvertTo = 'm4a' | 'flac'

// Songs whose file can't hold a cover.
export async function convertibleSongs(db: Database): Promise<Song[]> {
  return (await db.findMany(songs, { where: { status: 'ok' } })).filter((song) => !canHoldCover(song.relative_path))
}

export async function convertSong(db: Database, song: Song, to: ConvertTo, user: User | null) {
  let library = await db.find(musicLibraries, song.library_id)
  if (!library) throw new UserError('Its music folder is no longer in Manage › Libraries.')
  if (canHoldCover(song.relative_path)) throw new UserError('This file can hold a cover already.')
  let source = path.join(library.root_path, song.relative_path)
  if (!fs.existsSync(source)) throw new UserError("Its file isn't in the music folder any more.")
  let problem = checkWritable(library.root_path)
  if (problem) throw new UserError(problem)
  let relative = song.relative_path.replace(/\.[^./]+$/, `.${to}`)
  let target = path.join(library.root_path, relative)
  if (fs.existsSync(target)) throw new UserError(`There's already a file at ${relative}.`)

  // The cover TMS shows for it (from a picture next to it, as the file has none), put inside.
  let cover = song.cover ? path.join(coversDir, song.cover) : null
  if (cover && !fs.existsSync(cover)) cover = null
  let tmp = path.join(path.dirname(target), `.tms-convert-${song.id}.${to}`)
  let args = [
    '-v', 'error', '-y', '-i', source,
    ...(cover ? ['-i', cover, '-map', '0:a:0', '-map', '1:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic'] : ['-map', '0:a:0']),
    '-map_metadata', '0',
    ...(to === 'm4a' ? ['-c:a', 'aac', '-b:a', '256k', '-f', 'ipod'] : ['-c:a', 'flac', '-f', 'flac']),
    tmp,
  ]
  try {
    await execFileAsync('nice', ['-n', '10', 'ffmpeg', ...args], { timeout: 600_000 })
    // As long as the old one (a broken conversion would be shorter).
    let length = Number((await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', tmp])).stdout)
    if (!(Math.abs(length - Number(song.duration ?? 0)) < 2)) throw new UserError("The converted file wasn't as long as the old one; nothing was changed.")
    await fsp.rename(tmp, target)
  } finally {
    await fsp.rm(tmp, { force: true })
  }

  // The old file to the trash (Put back brings the file back, as a song of its own).
  let entry: SongTrashEntry = {
    id: ulid(),
    song_id: null,
    library_id: library.id,
    relative_path: song.relative_path,
    title: `${song.title} (the ${path.extname(song.relative_path).slice(1).toUpperCase()} before converting)`,
    artist: song.artist,
    size: fs.statSync(source).size,
    deleted_by: user?.id ?? null,
    deleted_at: Date.now(),
    gone_at: null,
  }
  let dir = path.join(library.root_path, '.tms-trash', entry.id)
  fs.mkdirSync(dir, { recursive: true })
  fs.renameSync(source, path.join(dir, path.basename(source)))
  await db.create(songTrash, entry)
  await addToConvertedList(library, song.relative_path, relative)
  await writeDeletedList(db, library)

  // The same song in its new file; the playing copy made for the old format isn't needed.
  await fsp.rm(convertedPath(song), { force: true })
  await db.update(songs, song.id, { relative_path: relative, convert_status: 'none', convert_error: null, updated_at: Date.now() })
  await rereadSong(db, library, relative)
  bump('scans')
}

async function addToConvertedList(library: MusicLibrary, from: string, to: string) {
  let file = path.join(library.root_path, CONVERTED_LIST)
  let list = { about: '', songs: [] as { from: string; to: string; converted_at: string }[] }
  try {
    list = JSON.parse(await fsp.readFile(file, 'utf8'))
  } catch {
    // A new list.
  }
  list.about =
    "Songs converted in TMS to a format that can hold a cover: 'from' (the old file, now in TMS's trash) became 'to'. A sync should put 'to' where 'from' was, and delete 'from' there. Paths are inside this folder."
  let slash = (rel: string) => rel.split(path.sep).join('/')
  list.songs.push({ from: slash(from), to: slash(to), converted_at: new Date().toISOString() })
  await fsp.writeFile(`${file}.tmp`, `${JSON.stringify(list, null, 1)}\n`)
  await fsp.rename(`${file}.tmp`, file)
}

// --- Converting several, in the background (one at a time) ---

export const convertAll = { running: false, done: 0, total: 0, problems: [] as string[] }

export function startConvertAll(db: Database, list: Song[], to: ConvertTo, user: User | null) {
  if (convertAll.running) return
  Object.assign(convertAll, { running: true, done: 0, total: list.length, problems: [] })
  void (async () => {
    for (let song of list) {
      try {
        let current = await db.find(songs, song.id)
        if (current) await convertSong(db, current, to, user)
      } catch (error) {
        convertAll.problems.push(`${song.title}: ${(error as Error).message}`)
      }
      convertAll.done++
      bump('scans')
    }
    convertAll.running = false
    bump('scans')
  })()
}
