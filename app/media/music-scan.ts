import { execFile } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { promisify } from 'node:util'
import type { Database } from 'remix/data-table'

import { dataDir } from '../data/db.ts'
import { convertNeeded } from '../data/music.ts'
import { musicLibraries, songs } from '../data/tables.ts'
import type { MusicLibrary, Song } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { trashedSongIds } from './music-trash.ts'
import { wakeSameSong } from './same-song.ts'
import { beginScanStatus, endScanStatus } from './scan.ts'
import type { ScanStatus } from './scan.ts'
import { bump } from './versions.ts'

const execFileAsync = promisify(execFile)

// Scanning a music folder. There's no review step: every audio file is a song that
// shows up straight away, with its info from the file's own tags; where tags are missing, the folders
// (Artist/Album/NN Title, as the tidy left them) and the file name fill in. The files are the truth and
// the song table is an index of them:
// - a new file is read and added; a file whose modification time changed is read again (tags edited);
// - a new file with the same audio as a missing song is that song, moved or renamed (its id, and so its
//   plays and later its playlists, stay);
// - files that are gone are marked missing (unless nothing at all is found: a drive not mounted).
// Files browsers can't play (WMA, ALAC…) get an AAC copy made in the background.

export const MUSIC_EXTENSIONS = ['.mp3', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.wav', '.wma', '.aif', '.aiff', '.alac', '.ape', '.wv', '.webm', '.mka']

export const coversDir = path.join(dataDir, 'music-covers')
export const convertedDir = path.join(dataDir, 'music-converted')

// Every music folder is looked at again this often, so new music shows up by itself.
const RESCAN_EVERY = 15 * 60 * 1000

export function startMusicScan(db: Database, library: MusicLibrary) {
  let status = beginScanStatus(library.id)
  if (!status) return
  scanMusic(db, library, status)
    .catch((error) => {
      console.error(`Music scan of ${library.root_path} failed:`, error)
      status.failed.push(String(error))
    })
    .finally(() => {
      endScanStatus(status)
      wakeConverter()
    })
}

// At server start: the background converter, and a scan of every music folder now and then.
export function startMusicWorker(db: Database) {
  void runConverter(db)
  let scanAll = async () => {
    for (let library of await db.findMany(musicLibraries)) startMusicScan(db, library)
  }
  setTimeout(() => void scanAll().catch(() => {}), 30_000)
  setInterval(() => void scanAll().catch(() => {}), RESCAN_EVERY)
}

export async function scanMusic(db: Database, library: MusicLibrary, status: ScanStatus) {
  let files = await walk(library.root_path)
  status.found = files.length
  let known = await db.findMany(songs, { where: { library_id: library.id } })
  let byPath = new Map(known.map((song) => [song.relative_path, song]))
  let onDisk = new Set(files.map((file) => file.relativePath))

  if (files.length > 0) {
    for (let song of known) {
      let next: 'ok' | 'missing' = onDisk.has(song.relative_path) ? 'ok' : 'missing'
      if (next === song.status) continue
      await db.update(songs, song.id, { status: next, updated_at: Date.now() })
      if (next === 'missing') status.missing++
      else status.returned++
    }
  } else if (known.length > 0) {
    status.failed.push('No music found in the folder, so nothing was marked missing. Is the drive connected?')
  }

  let todo = files.filter((file) => {
    let song = byPath.get(file.relativePath)
    return !song || song.modified_at !== file.modifiedAt
  })
  // A few files at a time, so the rest of the server stays quick.
  let queue = [...todo]
  let workers = Array.from({ length: 3 }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try {
        let added = await readSong(db, library, file)
        if (added) status.added++
      } catch (error) {
        status.failed.push(`${file.relativePath}: ${(error as Error).message}`)
      }
    }
  })
  await Promise.all(workers)
  if (status.added > 0 || status.missing > 0) bump('scans')
  if (status.added > 0) wakeSameSong()
}

interface FoundFile {
  relativePath: string
  size: number
  modifiedAt: number
}

// Reads one file and adds or updates its song. True when it's a new song.
async function readSong(db: Database, library: MusicLibrary, file: FoundFile): Promise<boolean> {
  let fullPath = path.join(library.root_path, file.relativePath)
  let probed = await probeSong(fullPath)
  let hash = await audioHash(fullPath).catch(() => null)
  let info = songInfo(file.relativePath, probed.tags)
  let now = Date.now()
  let fields = {
    relative_path: file.relativePath,
    ...info,
    duration: probed.duration,
    codec: probed.codec,
    bitrate: probed.bitrate,
    size: file.size,
    modified_at: file.modifiedAt,
    audio_hash: hash,
    status: 'ok' as const,
    updated_at: now,
  }

  // The same file read again, or a missing song that turned up under another name.
  let existing =
    (await db.findOne(songs, { where: { library_id: library.id, relative_path: file.relativePath } })) ??
    (hash ? await movedSong(db, library, hash) : null)
  let id = existing?.id ?? ulid(now)
  // The picture inside the file, else one next to it in an album's folder (folder.jpg, cover.jpg…).
  let name = coverName(id, info)
  let cover = probed.hasCover ? await saveCover(fullPath, name).catch(() => null) : null
  if (!cover && info.album) cover = await saveFolderCover(path.dirname(fullPath), name).catch(() => null)
  let convert = convertNeeded(probed.codec)

  if (existing) {
    await db.update(songs, existing.id, {
      ...fields,
      cover: cover ?? existing.cover,
      // A changed file needs a new copy; one that was fine stays as it is.
      convert_status: convert ? (existing.convert_status === 'done' && existing.modified_at === file.modifiedAt ? 'done' : 'queued') : 'none',
      convert_error: null,
    })
    return false
  }
  await db.create(songs, {
    id,
    library_id: library.id,
    ...fields,
    cover,
    convert_status: convert ? 'queued' : 'none',
    convert_error: null,
    created_at: now,
  })
  return true
}

// A missing song with this audio: the same file moved or renamed. Not one deleted in TMS (in the trash).
async function movedSong(db: Database, library: MusicLibrary, hash: string): Promise<Song | null> {
  let candidates = await db.findMany(songs, { where: { library_id: library.id, audio_hash: hash, status: 'missing' } })
  if (candidates.length === 0) return null
  let trashed = await trashedSongIds(db)
  return candidates.find((song) => !trashed.has(song.id)) ?? null
}

// Reads one file again (after TMS changed it: tags written, converted), updating its song.
export async function rereadSong(db: Database, library: MusicLibrary, relativePath: string) {
  let stat = await fsp.stat(path.join(library.root_path, relativePath))
  await readSong(db, library, { relativePath, size: stat.size, modifiedAt: Math.floor(stat.mtimeMs) })
}

// Files that can hold a cover inside (the others can be converted: app/media/music-convert.ts).
export function canHoldCover(relativePath: string): boolean {
  return ['.mp3', '.m4a', '.flac'].includes(path.extname(relativePath).toLowerCase())
}

export interface SongInfo {
  title: string
  artist: string | null
  album: string | null
  album_artist: string | null
  track: number | null
  disc: number | null
  year: number | null
}

// A song's info from its tags, with the folders and file name filling in what's missing.
// After the tidy a file sits at Artist/Album/NN Title.ext; "Unknown Artist" and an
// "Unknown" album mean nothing is known.
export function songInfo(relativePath: string, tags: Record<string, string>): SongInfo {
  let parts = relativePath.split('/')
  let stem = path.basename(relativePath, path.extname(relativePath))
  let named = /^(?:(\d+)-)?(\d{1,3})[\s._-]+(.+)$/.exec(stem)
  let folderArtist = parts.length >= 3 && parts[0] !== 'Unknown Artist' ? parts[0] : null
  let folderAlbum = parts.length >= 3 && parts[1] !== 'Unknown' ? parts[1] : null
  let number = (value: string | undefined) => {
    let match = /^\s*(\d+)/.exec(value ?? '')
    return match ? Number(match[1]) : null
  }
  let year = /\b(\d{4})\b/.exec(tags.date ?? tags.year ?? '')
  return {
    title: tags.title || (named && folderAlbum ? named[3] : stem) || stem,
    artist: tags.artist || folderArtist,
    album: tags.album || folderAlbum,
    album_artist: tags.album_artist || null,
    track: number(tags.track) ?? (named && folderAlbum ? Number(named[2]) : null),
    disc: number(tags.disc) ?? (named?.[1] && folderAlbum ? Number(named[1]) : null),
    year: year ? Number(year[1]) : null,
  }
}

interface ProbedSong {
  duration: number | null
  codec: string | null
  bitrate: number | null
  hasCover: boolean
  tags: Record<string, string>
}

// The file's audio and tags (container tags, then the audio stream's, e.g. Ogg). Never changes the file.
async function probeSong(file: string): Promise<ProbedSong> {
  let { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], {
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  })
  let data = JSON.parse(stdout)
  let streams: { codec_type?: string; codec_name?: string; bit_rate?: string; disposition?: { attached_pic?: number }; tags?: Record<string, string> }[] =
    data.streams ?? []
  let audio = streams.find((stream) => stream.codec_type === 'audio')
  if (!audio) throw new Error('No sound in this file.')
  let tags: Record<string, string> = {}
  for (let source of [audio.tags ?? {}, data.format?.tags ?? {}]) {
    for (let [key, value] of Object.entries(source as Record<string, string>)) {
      let name = key.toLowerCase().replace('tracknumber', 'track').replace('discnumber', 'disc').replace('albumartist', 'album_artist')
      if (typeof value === 'string' && value.trim()) tags[name] = value.trim()
    }
  }
  let duration = Number.parseFloat(data.format?.duration)
  let bitrate = Number.parseInt(audio.bit_rate ?? data.format?.bit_rate ?? '', 10)
  return {
    duration: Number.isFinite(duration) ? duration : null,
    codec: audio.codec_name ?? null,
    bitrate: Number.isFinite(bitrate) ? bitrate : null,
    hasCover: streams.some((stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic),
    tags,
  }
}

// A checksum of the first audio stream's data, copied as it is (no decoding, so it's quick).
async function audioHash(file: string): Promise<string> {
  let { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-c', 'copy', '-f', 'hash', '-hash', 'sha256', '-'], {
    timeout: 120_000,
    maxBuffer: 1024 * 1024,
  })
  let match = /SHA256=([0-9a-f]+)/i.exec(stdout)
  if (!match) throw new Error('No checksum')
  return match[1]
}

// An album's songs share one cover file; a song without an album has its own.
function coverName(songId: string, info: SongInfo): string {
  let key = info.album ? `${(info.album_artist ?? info.artist ?? '').toLowerCase()}|${info.album.toLowerCase()}` : songId
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 20)
}

// Copies the picture inside the file (no re-encoding) to the covers folder. Returns its file name.
async function saveCover(file: string, name: string): Promise<string | null> {
  fs.mkdirSync(coversDir, { recursive: true })
  for (let ext of ['.jpg', '.png']) if (fs.existsSync(path.join(coversDir, name + ext))) return name + ext
  let tmp = path.join(coversDir, `${name}.tmp`)
  await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'image2', tmp], { timeout: 60_000 })
  let head = Buffer.alloc(4)
  let handle = await fsp.open(tmp, 'r')
  await handle.read(head, 0, 4, 0)
  await handle.close()
  let ext = head[0] === 0x89 && head[1] === 0x50 ? '.png' : head[0] === 0xff && head[1] === 0xd8 ? '.jpg' : null
  if (!ext) {
    await fsp.rm(tmp, { force: true })
    return null
  }
  await fsp.rename(tmp, path.join(coversDir, name + ext))
  return name + ext
}

// A picture in the song's folder: one named like a cover first, else the only or first picture there.
async function saveFolderCover(dir: string, name: string): Promise<string | null> {
  for (let ext of ['.jpg', '.png']) if (fs.existsSync(path.join(coversDir, name + ext))) return name + ext
  let pictures = (await fsp.readdir(dir)).filter((file) => /\.(jpe?g|png)$/i.test(file)).sort()
  let pick = pictures.find((file) => /^(cover|folder|front|album)\b/i.test(file)) ?? pictures.find((file) => !/back|cd|disc|inlay|inside/i.test(file))
  if (!pick) return null
  fs.mkdirSync(coversDir, { recursive: true })
  let ext = /\.png$/i.test(pick) ? '.png' : '.jpg'
  await fsp.copyFile(path.join(dir, pick), path.join(coversDir, name + ext))
  return name + ext
}

async function walk(root: string): Promise<FoundFile[]> {
  let found: FoundFile[] = []
  let visit = async (dir: string) => {
    for (let entry of await fsp.readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      let full = path.join(dir, entry.name)
      if (entry.isDirectory()) await visit(full)
      else if (entry.isFile() && MUSIC_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) {
        let stat = await fsp.stat(full)
        found.push({ relativePath: path.relative(root, full), size: stat.size, modifiedAt: Math.floor(stat.mtimeMs) })
      }
    }
  }
  await visit(root)
  return found.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

// --- The AAC copies of songs browsers can't play ---

let wake: (() => void) | null = null

export function wakeConverter() {
  wake?.()
}

export function convertedPath(song: Song): string {
  return path.join(convertedDir, `${song.id}.m4a`)
}

// Copy-protected files (old shops' and subscriptions' DRM, e.g. Zune's WMAs): their sound is locked, so they can't be
// played or converted; TMS doesn't get around copy protection. Their header names the protection.
export const COPY_PROTECTED = 'copy-protected'
async function copyProtected(file: string): Promise<boolean> {
  let handle = await fsp.open(file, 'r')
  try {
    let { buffer, bytesRead } = await handle.read(Buffer.alloc(256 * 1024), 0, 256 * 1024, 0)
    let head = buffer.subarray(0, bytesRead)
    return head.includes(Buffer.from('WRMHEADER', 'utf16le')) || head.includes(Buffer.from('DRMv1')) || head.includes(Buffer.from('WRMHEADER'))
  } finally {
    await handle.close()
  }
}

async function seconds(file: string): Promise<number> {
  let { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
  return Number(stdout) || 0
}

async function runConverter(db: Database) {
  fs.mkdirSync(convertedDir, { recursive: true })
  // Copies made before copies were checked: one much shorter than its song is made again (and so
  // found to be copy-protected, or a broken file).
  for (let song of await db.findMany(songs, { where: { convert_status: 'done', status: 'ok' } }).catch(() => [])) {
    let length = await seconds(convertedPath(song)).catch(() => 0)
    if (length < Number(song.duration ?? 0) - 2) await db.update(songs, song.id, { convert_status: 'queued' })
  }
  // Failed before copy protection was looked for: looked at again.
  for (let song of await db.findMany(songs, { where: { convert_status: 'failed', status: 'ok' } }).catch(() => [])) {
    if (song.convert_error !== COPY_PROTECTED && !song.convert_error?.startsWith('The file is damaged')) await db.update(songs, song.id, { convert_status: 'queued' })
  }
  while (true) {
    let song = await db.findOne(songs, { where: { convert_status: 'queued', status: 'ok' }, orderBy: ['created_at', 'asc'] }).catch(() => null)
    if (!song) {
      await new Promise<void>((resolve) => {
        wake = resolve
        setTimeout(resolve, 60_000)
      })
      wake = null
      continue
    }
    let library = await db.find(musicLibraries, song.library_id)
    let out = convertedPath(song)
    try {
      if (!library) throw new Error('Music folder not found.')
      let source = path.join(library.root_path, song.relative_path)
      if (await copyProtected(source)) throw new Error(COPY_PROTECTED)
      await execFileAsync(
        'nice',
        ['-n', '19', 'ffmpeg', '-v', 'error', '-y', '-i', source, '-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-f', 'mp4', `${out}.tmp`],
        { timeout: 30 * 60_000 },
      )
      // A copy much shorter than the song: the file is broken (it can't be read through).
      if ((await seconds(`${out}.tmp`)) < Number(song.duration ?? 0) - 2) throw new Error("The file is damaged: it can't be read to its end.")
      await fsp.rename(`${out}.tmp`, out)
      await db.update(songs, song.id, { convert_status: 'done', convert_error: null })
    } catch (error) {
      await fsp.rm(`${out}.tmp`, { force: true })
      await fsp.rm(out, { force: true })
      await db.update(songs, song.id, { convert_status: 'failed', convert_error: String((error as Error).message ?? error).slice(0, 500) })
    }
    bump('scans')
  }
}

// --- Writing tags ---

export interface SongTags {
  title: string
  artist: string | null
  album: string | null
  album_artist: string | null
  track: number | null
  disc: number | null
  year: number | null
}

// The extensions whose container ffmpeg can write tags into without touching the sound.
const TAGGABLE: Record<string, string[]> = {
  '.mp3': ['-f', 'mp3', '-id3v2_version', '3', '-write_id3v1', '0'],
  '.flac': ['-f', 'flac'],
  '.m4a': ['-f', 'ipod'],
  '.ogg': ['-f', 'ogg'],
  '.opus': ['-f', 'opus'],
  '.wma': ['-f', 'asf'],
}

export function canWriteTags(relativePath: string): boolean {
  return path.extname(relativePath).toLowerCase() in TAGGABLE
}

// Writes the song's info into its file (the sound and any cover inside are copied as they are; MP3s get ID3
// v2.3, which more players read than v2.4), then reads the song again. A new cover (a JPEG or PNG file) is put
// inside too, for MP3, M4A and FLAC. The file stays where it is: moving it is left to a sync.
export async function writeSongTags(db: Database, song: Song, tags: SongTags, newCover: string | null = null) {
  let library = await db.find(musicLibraries, song.library_id)
  if (!library) throw new Error('Music folder not found.')
  let fullPath = path.join(library.root_path, song.relative_path)
  let ext = path.extname(fullPath).toLowerCase()
  let format = TAGGABLE[ext]
  if (!format) throw new Error(`Tags can't be written into ${ext} files.`)
  let meta = (key: string, value: string | number | null) => ['-metadata', `${key}=${value ?? ''}`]
  let withCover = newCover && canHoldCover(fullPath)
  let tmp = path.join(path.dirname(fullPath), `.tms-tags-${song.id}${ext}`)
  let args = [
    '-v', 'error', '-y', '-i', fullPath,
    ...(withCover ? ['-i', newCover!, '-map', '0:a', '-map', '1:0', '-disposition:v:0', 'attached_pic'] : ['-map', '0']),
    '-c', 'copy', '-map_metadata', '0',
    ...meta('title', tags.title),
    ...meta('artist', tags.artist),
    ...meta('album', tags.album),
    ...meta('album_artist', tags.album_artist),
    ...meta('track', tags.track),
    ...meta('disc', tags.disc),
    ...meta('date', tags.year),
    ...format,
    tmp,
  ]
  try {
    await execFileAsync('ffmpeg', args, { timeout: 120_000 })
    // The new file must have the same sound before it replaces the old one.
    let [before, after] = await Promise.all([audioHash(fullPath), audioHash(tmp)])
    if (before !== after) throw new Error('The sound changed while writing the tags; the file was left as it was.')
    await fsp.rename(tmp, fullPath)
  } finally {
    await fsp.rm(tmp, { force: true })
  }
  if (withCover) {
    // The cover file for the album (or song) is replaced, so the pages show the new one.
    let name = coverName(song.id, tags)
    for (let old of ['.jpg', '.png']) await fsp.rm(path.join(coversDir, name + old), { force: true })
  }
  let stat = await fsp.stat(fullPath)
  await readSong(db, library, { relativePath: song.relative_path, size: stat.size, modifiedAt: Math.floor(stat.mtimeMs) })
}
