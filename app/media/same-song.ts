import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { promisify } from 'node:util'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { musicLibraries, musicQueue, musicStates, playlistSongs, songFingerprints, songPairs, songPlays, songs } from '../data/tables.ts'
import type { Song, SongPair, User } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { UserError } from './images.ts'
import { convertedPath, wakeConverter } from './music-scan.ts'
import { deleteSongs, trashedSongIds } from './music-trash.ts'
import { bump } from './versions.ts'

const execFileAsync = promisify(execFile)

// Same song? A file renamed or moved is found by the scan already (the same audio
// checksum). This finds the same song in a different file, e.g. a re-encoded or better copy, by how it sounds:
// each song's Chromaprint fingerprint (ffmpeg's, the same as fpcalc's), the first 120 seconds.
// - Both files there: never joined by themselves. Manage › Music › Same song? shows the two side by side, and
//   one picks "Same song" (keeping one file: the other's playlists and plays move to it, its file goes to the
//   trash) or "Different songs" (never asked again).
// - The older song's file gone (not deleted in TMS) and a new one sounding the same and as long: the new file
//   takes the older song's place by itself, keeping its id, playlists and plays. Listed to check, with Undo.
// Scores: the share of equal bits where the fingerprints overlap, at the best alignment. Calibrated on a real
// library: unrelated songs 0.52–0.61, a real match 0.94.

export const SURE = 0.75
export const MAYBE = 0.68
// Seconds two files of the same song may differ in length (for a link made by itself).
const SAME_LENGTH = 2

// --- Fingerprints ---

async function makeFingerprint(file: string): Promise<Uint32Array> {
  let { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', file, '-t', '120', '-ac', '1', '-f', 'chromaprint', '-fp_format', 'raw', '-'], {
    encoding: 'buffer',
    maxBuffer: 4 * 1024 * 1024,
    timeout: 180_000,
  })
  if (stdout.length < 400) throw new Error('Too short to fingerprint.')
  return decode(Buffer.from(stdout).toString('base64'))
}

function decode(base64: string): Uint32Array {
  let bytes = Buffer.from(base64, 'base64')
  let copy = new Uint8Array(bytes.length - (bytes.length % 4))
  copy.set(bytes.subarray(0, copy.length))
  return new Uint32Array(copy.buffer)
}

function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

// The best alignment within about ±5 seconds of the start; the share of equal bits where they overlap.
export function similarity(a: Uint32Array, b: Uint32Array): number {
  let best = 0
  for (let offset = -40; offset <= 40; offset += 2) {
    let from = Math.max(0, -offset)
    let to = Math.min(a.length, b.length - offset)
    if (to - from < 100) continue
    let different = 0
    for (let i = from; i < to; i++) different += popcount((a[i] ^ b[i + offset]) >>> 0)
    best = Math.max(best, 1 - different / (32 * (to - from)))
  }
  return best
}

// All fingerprints in memory, with a rough index (the top bits of the first 400 numbers) to find candidates.
interface Index {
  prints: Map<string, Uint32Array>
  buckets: Map<number, Set<string>>
}

function indexAdd(index: Index, songId: string, print: Uint32Array) {
  index.prints.set(songId, print)
  for (let x of new Set(print.subarray(0, 400))) {
    let key = x >>> 12
    let bucket = index.buckets.get(key) ?? new Set<string>()
    bucket.add(songId)
    index.buckets.set(key, bucket)
  }
}

function indexRemove(index: Index, songId: string) {
  let print = index.prints.get(songId)
  if (!print) return
  index.prints.delete(songId)
  for (let x of new Set(print.subarray(0, 400))) index.buckets.get(x >>> 12)?.delete(songId)
}

// The songs sounding most like this one, best first.
export function bestMatches(index: Index, songId: string, print: Uint32Array): { songId: string; score: number }[] {
  let votes = new Map<string, number>()
  for (let x of new Set(print.subarray(0, 400))) {
    for (let other of index.buckets.get(x >>> 12) ?? []) if (other !== songId) votes.set(other, (votes.get(other) ?? 0) + 1)
  }
  return [...votes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([other]) => ({ songId: other, score: similarity(print, index.prints.get(other)!) }))
    .filter((match) => match.score >= MAYBE)
    .sort((a, b) => b.score - a.score)
}

// --- Joining two songs ---

// Moves everything pointing at one song (playlists, plays, queues, what's playing) to another.
async function moveSongRefs(db: Database, from: string, to: string) {
  await db.query(playlistSongs).where({ song_id: from }).update({ song_id: to })
  await db.query(songPlays).where({ song_id: from }).update({ song_id: to })
  await db.query(musicQueue).where({ song_id: from }).update({ song_id: to })
  await db.query(musicStates).where({ song_id: from }).update({ song_id: to })
  for (let state of await db.findMany(musicStates)) {
    if (!state.song_ids.includes(from)) continue
    let ids = (JSON.parse(state.song_ids) as string[]).map((id) => (id === from ? to : id))
    await db.update(musicStates, state.user_id, { song_ids: JSON.stringify(ids) })
  }
}

// The file-made fields of a song (what the scan reads), to give one song another's file.
function fileFields(song: Song) {
  let { id: _, library_id: _l, created_at: _c, ...rest } = song
  return rest
}

// A new file takes a missing song's place: the old song keeps its id (and so its playlists and plays).
async function link(db: Database, index: Index, old: Song, found: Song, score: number) {
  await db.create(songPairs, {
    id: ulid(),
    song_a: old.id,
    song_b: null,
    kind: 'linked',
    score,
    old_path: old.relative_path,
    new_path: found.relative_path,
    decision: null,
    decided_at: null,
    created_at: Date.now(),
  })
  await moveSongRefs(db, found.id, old.id)
  let print = index.prints.get(found.id)
  let fingerprint = await db.find(songFingerprints, found.id)
  // The new file's converted copy (if it has one) under the old song's id.
  let copied = found.convert_status === 'done' && fs.existsSync(convertedPath(found))
  if (copied) fs.renameSync(convertedPath(found), convertedPath(old))
  await db.delete(songs, found.id)
  await db.update(songs, old.id, { ...fileFields(found), status: 'ok', convert_status: copied || found.convert_status === 'none' ? found.convert_status : 'queued', updated_at: Date.now() })
  indexRemove(index, found.id)
  if (fingerprint) await db.query(songFingerprints).upsert({ song_id: old.id, fingerprint: fingerprint.fingerprint, error: null, made_at: fingerprint.made_at })
  indexRemove(index, old.id)
  if (print) indexAdd(index, old.id, print)
  if (!copied) wakeConverter()
  bump('scans')
}

// Looks for songs sounding like this one (just fingerprinted): links it to a missing one, or asks.
async function compare(db: Database, index: Index, song: Song, print: Uint32Array) {
  let matches = bestMatches(index, song.id, print)
  if (matches.length === 0) return
  let others = new Map((await db.findMany(songs, { where: inList(songs.id, matches.map((m) => m.songId)) })).map((s) => [s.id, s]))
  let trashed = await trashedSongIds(db)
  let pairs = await db.findMany(songPairs, { where: inList(songPairs.song_a, [song.id, ...others.keys()]) })
  let paired = (a: string, b: string) => pairs.some((p) => (p.song_a === a && p.song_b === b) || (p.song_a === b && p.song_b === a))
  for (let { songId, score } of matches) {
    let other = others.get(songId)
    if (!other || other.library_id !== song.library_id || paired(song.id, other.id)) continue
    if (other.status === 'missing') {
      if (trashed.has(other.id) || song.status !== 'ok' || score < SURE) continue
      if (Math.abs(Number(other.duration ?? 0) - Number(song.duration ?? 0)) > SAME_LENGTH) continue
      // Undone before: this file isn't that song.
      if (pairs.some((p) => p.kind === 'linked' && p.song_a === other.id && p.new_path === song.relative_path && p.decision === 'different')) continue
      await link(db, index, other, song, score)
      return
    }
    let [a, b] = other.created_at <= song.created_at ? [other, song] : [song, other]
    await db.create(songPairs, { id: ulid(), song_a: a.id, song_b: b.id, kind: 'ask', score, old_path: null, new_path: null, decision: null, decided_at: null, created_at: Date.now() })
    bump('scans')
  }
}

// --- The worker ---

// Fingerprints the songs that have none, comparing each with the others. One pass; the worker repeats it.
export async function sameSongPass(db: Database, index: Index = newIndex()): Promise<Index> {
  if (index.prints.size === 0) for (let row of await db.findMany(songFingerprints)) if (row.fingerprint) indexAdd(index, row.song_id, decode(row.fingerprint))
  let folders = new Map((await db.findMany(musicLibraries)).map((l) => [l.id, l]))
  let done = new Set((await db.findMany(songFingerprints)).map((row) => row.song_id))
  let waiting = (await db.findMany(songs, { where: { status: 'ok' }, orderBy: ['created_at', 'asc'] })).filter((song) => !done.has(song.id))
  for (let song of waiting) {
    let current = await db.find(songs, song.id)
    let library = current && folders.get(current.library_id)
    if (!current || !library || current.status !== 'ok') continue
    try {
      let print = await makeFingerprint(path.join(library.root_path, current.relative_path))
      await db.query(songFingerprints).upsert({ song_id: current.id, fingerprint: Buffer.from(print.buffer).toString('base64'), error: null, made_at: Date.now() })
      indexAdd(index, current.id, print)
      await compare(db, index, current, print)
    } catch (error) {
      await db.query(songFingerprints).upsert({ song_id: current.id, fingerprint: null, error: String((error as Error).message ?? error).slice(0, 300), made_at: Date.now() })
    }
  }
  // Songs gone for good leave the index.
  for (let id of [...index.prints.keys()]) if (!(await db.find(songs, id))) indexRemove(index, id)
  return index
}

function newIndex(): Index {
  return { prints: new Map(), buckets: new Map() }
}

let wakeWorker: (() => void) | null = null

// In the background: a pass two minutes after starting, then after each scan that added songs (or every 15 minutes).
export function startSameSongWorker(db: Database) {
  void (async () => {
    await new Promise((resolve) => setTimeout(resolve, 120_000))
    let index = newIndex()
    for (;;) {
      index = await sameSongPass(db, index).catch((error) => {
        console.error('Same song? failed:', error)
        return index
      })
      await new Promise<void>((resolve) => {
        wakeWorker = resolve
        setTimeout(resolve, 15 * 60_000).unref()
      })
      wakeWorker = null
    }
  })()
}

export function wakeSameSong() {
  wakeWorker?.()
}

// --- Manage › Music › Same song? ---

export interface PairView {
  pair: SongPair
  a: Song | null
  b: Song | null
}

// The pairs to look at (not decided yet), then those decided or linked lately (to check or undo).
export async function loadPairs(db: Database): Promise<{ open: PairView[]; done: PairView[] }> {
  let pairs = await db.findMany(songPairs, { orderBy: ['created_at', 'desc'] })
  let ids = [...new Set(pairs.flatMap((p) => [p.song_a, p.song_b ?? '']).filter(Boolean))]
  let byId = new Map((ids.length ? await db.findMany(songs, { where: inList(songs.id, ids) }) : []).map((s) => [s.id, s]))
  let views = pairs.map((pair) => ({ pair, a: byId.get(pair.song_a) ?? null, b: pair.song_b ? (byId.get(pair.song_b) ?? null) : null }))
  let open = views.filter((v) => v.pair.kind === 'ask' && !v.pair.decision && v.a?.status === 'ok' && v.b?.status === 'ok').sort((x, y) => y.pair.score - x.pair.score)
  let done = views.filter((v) => v.pair.kind === 'linked' || v.pair.decision).slice(0, 50)
  return { open, done }
}

// "Same song": keep one file; the other's playlists and plays move to it, and its file goes to the trash.
export async function sameSong(db: Database, pairId: string, keepId: string, user: User | null) {
  let pair = await db.find(songPairs, pairId)
  if (!pair || pair.kind !== 'ask' || pair.decision) throw new UserError('That was decided already.')
  let dropId = keepId === pair.song_a ? pair.song_b : keepId === pair.song_b ? pair.song_a : null
  if (!dropId) throw new UserError('Pick one of the two.')
  let { deleted, problems } = await deleteSongs(db, [dropId], user)
  if (deleted === 0) throw new UserError(problems[0] ?? "The other file couldn't be deleted.")
  await moveSongRefs(db, dropId, keepId)
  await db.update(songPairs, pair.id, { decision: 'same', decided_at: Date.now() })
}

export async function differentSongs(db: Database, pairId: string) {
  let pair = await db.find(songPairs, pairId)
  if (!pair || pair.decision) throw new UserError('That was decided already.')
  await db.update(songPairs, pair.id, { decision: 'different', decided_at: Date.now() })
}

// Undo a link made by itself: the older song goes back to its own (missing) file, and the new file shows up as
// a song of its own at the next scan.
export async function undoLink(db: Database, pairId: string) {
  let pair = await db.find(songPairs, pairId)
  if (!pair || pair.kind !== 'linked' || pair.decision || !pair.old_path) throw new UserError('That was undone already.')
  let song = await db.find(songs, pair.song_a)
  if (!song) throw new UserError('That song is gone.')
  if (await db.findOne(songs, { where: { library_id: song.library_id, relative_path: pair.old_path } })) {
    throw new UserError(`Another song is at ${pair.old_path} now.`)
  }
  // Its checksum was the new file's: without it, the scan won't take the file for this song again.
  await db.update(songs, song.id, { relative_path: pair.old_path, status: 'missing', audio_hash: null, updated_at: Date.now() })
  await db.delete(songFingerprints, song.id)
  await db.update(songPairs, pair.id, { decision: 'different', decided_at: Date.now() })
  bump('scans')
}
