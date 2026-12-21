import { execFile } from 'node:child_process'
import * as path from 'node:path'
import { promisify } from 'node:util'
import type { Database } from 'remix/data-table'

import { musicLibraries, settings } from '../data/tables.ts'
import type { Song } from '../data/tables.ts'
import { UserError } from './images.ts'
import { bump } from './versions.ts'
import type { FoundSong } from './musicbrainz.ts'

const execFileAsync = promisify(execFile)

// AcoustID (acoustid.org): finds a song by how it sounds. TMS sends
// the song's Chromaprint fingerprint (the first 120 seconds, the same as fpcalc's) and its length, with the user's
// own free API key; nothing else. The answer is MusicBrainz recordings, with the releases they're on.

const KEY = 'acoustid_key'
const API = 'https://api.acoustid.org/v2/lookup'

export async function acoustidKey(db: Database): Promise<string | null> {
  return (await db.find(settings, KEY))?.value || null
}

// Checks the key with AcoustID before saving it (null removes it). Returns what's wrong, or null when saved.
export async function setAcoustidKey(db: Database, key: string | null): Promise<string | null> {
  if (key === null) {
    await db.delete(settings, KEY)
    return null
  }
  try {
    // A made-up fingerprint: a working key gets "invalid fingerprint" (code 3), a wrong one "invalid API key" (4).
    await lookup(key, 'AQAAAA', 60)
  } catch (error) {
    if (error instanceof AcoustidError && error.code === 3) {
      // The key works.
    } else if (error instanceof UserError) return error.message
    else throw error
  }
  await db.query(settings).upsert({ key: KEY, value: key })
  return null
}

class AcoustidError extends UserError {
  code: number
  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

// At most three requests a second (AcoustID's limit).
let last = 0
async function lookup(key: string, fingerprint: string, duration: number): Promise<AcoustidResult[]> {
  let wait = last + 340 - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  last = Date.now()
  let body = new URLSearchParams({ client: key, meta: 'recordings releases tracks sources', duration: String(Math.round(duration)), fingerprint, format: 'json' })
  let response = await fetch(API, { method: 'POST', body, signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!response) throw new UserError("AcoustID couldn't be reached. Try again in a moment.")
  let data = (await response.json().catch(() => null)) as { status?: string; error?: { code?: number; message?: string }; results?: AcoustidResult[] } | null
  if (data?.status === 'error') {
    // 4: invalid API key (acoustid.org/webservice).
    if (data.error?.code === 4) throw new AcoustidError(4, "AcoustID didn't accept the key. Check it's the application's API key (not your user key).")
    throw new AcoustidError(data.error?.code ?? 0, `AcoustID answered: ${data.error?.message ?? 'an error'}.`)
  }
  if (!response.ok || !data) throw new UserError(`AcoustID answered ${response.status}.`)
  return data.results ?? []
}

interface Artist {
  name: string
  joinphrase?: string
}
interface AcoustidResult {
  score: number
  recordings?: {
    id: string
    // How many people's files were matched to this recording: the more, the surer.
    sources?: number
    title?: string
    duration?: number
    artists?: Artist[]
    releases?: {
      id: string
      title?: string
      date?: { year?: number }
      artists?: Artist[]
      mediums?: { position?: number; tracks?: { position?: number }[] }[]
    }[]
  }[]
}

const credit = (list: Artist[] | undefined) => (list ?? []).map((a) => a.name + (a.joinphrase ?? '')).join('').trim() || null

// The song's fingerprint in AcoustID's form (compressed, base64).
async function fingerprint(file: string): Promise<string> {
  let { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', file, '-t', '120', '-ac', '1', '-f', 'chromaprint', '-fp_format', 'base64', '-'], {
    maxBuffer: 1024 * 1024,
    timeout: 180_000,
  })
  let text = stdout.trim()
  if (text.length < 20) throw new UserError("This file is too short or quiet to identify.")
  return text
}

// What the song might be, best match first: each recording on up to two of its releases (for album, year, track
// and cover), as the MusicBrainz search gives them.
export async function identifySong(db: Database, song: Song): Promise<FoundSong[]> {
  let key = await acoustidKey(db)
  if (!key) throw new UserError('Add an AcoustID key in Manage › Online info first.')
  let library = await db.find(musicLibraries, song.library_id)
  if (!library) throw new UserError('Its music folder is no longer in Manage › Libraries.')
  let results = await lookup(key, await fingerprint(path.join(library.root_path, song.relative_path)), Number(song.duration ?? 0))
  let found: FoundSong[] = []
  for (let result of results.sort((a, b) => b.score - a.score)) {
    if (result.score < 0.5) continue
    // One fingerprint can be linked to several recordings (a sample, a mix): the most matched first, then the
    // closest in length to this file.
    let length = Number(song.duration ?? 0)
    let recordings = [...(result.recordings ?? [])].sort(
      (a, b) => (b.sources ?? 0) - (a.sources ?? 0) || Math.abs((a.duration ?? 0) - length) - Math.abs((b.duration ?? 0) - length),
    )
    for (let recording of recordings) {
      if (!recording.title) continue
      let releases = recording.releases?.length ? recording.releases.slice(0, 2) : [null]
      for (let release of releases) {
        let medium = release?.mediums?.[0]
        found.push({
          title: recording.title,
          artist: credit(recording.artists),
          album: release?.title ?? null,
          albumArtist: release ? credit(release.artists) : null,
          year: release?.date?.year ?? null,
          track: medium?.tracks?.[0]?.position ?? null,
          disc: medium?.position ?? null,
          length: recording.duration ?? null,
          releaseId: release?.id ?? null,
        })
      }
    }
  }
  return found.slice(0, 12)
}

// --- Identify all (Manage › Music › Missing info): every song without an artist, one at a time in the background.
// Only suggestions: kept in memory until TMS restarts; nothing is written until the user picks "Use this".

export interface IdentifyAll {
  running: boolean
  done: number
  total: number
  // Song id → the best match, or null when AcoustID doesn't know it.
  found: Map<string, FoundSong | null>
  problem: string | null
}

export const identifyAll: IdentifyAll = { running: false, done: 0, total: 0, found: new Map(), problem: null }

export function startIdentifyAll(db: Database, list: Song[]) {
  if (identifyAll.running) return
  let todo = list.filter((song) => !identifyAll.found.has(song.id))
  Object.assign(identifyAll, { running: true, done: 0, total: todo.length, problem: null })
  void (async () => {
    for (let song of todo) {
      try {
        identifyAll.found.set(song.id, (await identifySong(db, song))[0] ?? null)
      } catch (error) {
        if (!(error instanceof UserError)) console.error('Identify by sound failed:', song.relative_path, error)
        // A key or connection problem stops it; a file that can't be read is just skipped.
        if (error instanceof UserError && /key|reached|answered/.test(error.message)) {
          identifyAll.problem = error.message
          break
        }
      }
      identifyAll.done++
      bump('scans')
    }
    identifyAll.running = false
    bump('scans')
  })()
}
