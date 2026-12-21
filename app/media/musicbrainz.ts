import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'

// Looking songs and albums up on MusicBrainz: free, no account or key. Covers come
// from the Cover Art Archive. MusicBrainz asks for at most one request a second and an identifying
// User-Agent; TMS names itself only (no contact address is sent).

const API = 'https://musicbrainz.org/ws/2'
const AGENT = 'TMS/1.0 (home media server)'

let lastCall = 0
async function call(pathAndQuery: string, tries = 3): Promise<unknown> {
  let wait = lastCall + 1100 - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastCall = Date.now()
  let response = await fetch(`${API}${pathAndQuery}`, { headers: { 'User-Agent': AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  // Too many requests: wait a little and ask again.
  if (response.status === 503 && tries > 1) {
    await new Promise((resolve) => setTimeout(resolve, 2500))
    return call(pathAndQuery, tries - 1)
  }
  if (response.status === 503) throw new Error('MusicBrainz is busy right now. Try again in a moment.')
  if (!response.ok) throw new Error(`MusicBrainz answered ${response.status}.`)
  return response.json()
}

// Lucene query parts: quoted, with quotes and backslashes escaped.
function field(name: string, value: string | null | undefined): string | null {
  let text = (value ?? '').trim()
  return text ? `${name}:"${text.replace(/["\\]/g, ' ')}"` : null
}

interface Credit {
  name: string
  joinphrase?: string
}
const credit = (list: Credit[] | undefined) => (list ?? []).map((part) => part.name + (part.joinphrase ?? '')).join('').trim() || null
const yearOf = (date: string | undefined) => (date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null)

export interface FoundSong {
  title: string
  artist: string | null
  album: string | null
  albumArtist: string | null
  year: number | null
  track: number | null
  disc: number | null
  // Seconds.
  length: number | null
  releaseId: string | null
}

// Songs by name (and artist, when known), with the albums they're on.
export async function findSongs(title: string, artist: string | null): Promise<FoundSong[]> {
  let query = [field('recording', title), field('artist', artist)].filter(Boolean).join(' AND ')
  let data = (await call(`/recording?query=${encodeURIComponent(query)}&fmt=json&limit=15`)) as {
    recordings?: {
      title: string
      length?: number
      'artist-credit'?: Credit[]
      releases?: { id: string; title: string; date?: string; 'artist-credit'?: Credit[]; media?: { position?: number; track?: { number?: string }[] }[] }[]
    }[]
  }
  let found: FoundSong[] = []
  for (let recording of data.recordings ?? []) {
    let artistName = credit(recording['artist-credit'])
    let releases = recording.releases?.length ? recording.releases.slice(0, 2) : [null]
    for (let release of releases) {
      let medium = release?.media?.[0]
      let number = Number.parseInt(medium?.track?.[0]?.number ?? '', 10)
      found.push({
        title: recording.title,
        artist: artistName,
        album: release?.title ?? null,
        albumArtist: release ? credit(release['artist-credit']) : null,
        year: yearOf(release?.date),
        track: Number.isFinite(number) ? number : null,
        disc: medium?.position ?? null,
        length: recording.length ? Math.round(recording.length / 1000) : null,
        releaseId: release?.id ?? null,
      })
    }
  }
  return found.slice(0, 12)
}

export interface FoundAlbum {
  id: string
  title: string
  artist: string | null
  year: number | null
  tracks: number | null
}

// Albums by name (and artist).
export async function findAlbums(album: string, artist: string | null): Promise<FoundAlbum[]> {
  let query = [field('release', album), field('artist', artist)].filter(Boolean).join(' AND ')
  let data = (await call(`/release?query=${encodeURIComponent(query)}&fmt=json&limit=12`)) as {
    releases?: { id: string; title: string; date?: string; 'track-count'?: number; 'artist-credit'?: Credit[] }[]
  }
  return (data.releases ?? []).map((release) => ({
    id: release.id,
    title: release.title,
    artist: credit(release['artist-credit']),
    year: yearOf(release.date),
    tracks: release['track-count'] ?? null,
  }))
}

// The album's front cover from the Cover Art Archive, shown in the results (a small one).
export function coverPreview(releaseId: string): string {
  return `https://coverartarchive.org/release/${encodeURIComponent(releaseId)}/front-250`
}

// Downloads the album's front cover (a large one) to a temporary file. Null when it has none.
export async function downloadCover(releaseId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/.test(releaseId)) return null
  let response = await fetch(`https://coverartarchive.org/release/${releaseId}/front-500`, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(30_000) }).catch(() => null)
  if (!response?.ok) return null
  let bytes = Buffer.from(await response.arrayBuffer())
  let ext = bytes[0] === 0x89 ? '.png' : '.jpg'
  let file = path.join(os.tmpdir(), `tms-cover-${releaseId}${ext}`)
  await fs.writeFile(file, bytes)
  return file
}

// Albums that have these songs on them: the surest way when the album's own name is wrong or odd (e.g. "✝").
export async function findAlbumsBySongs(titles: string[], artist: string | null): Promise<FoundAlbum[]> {
  let seen = new Map<string, FoundAlbum & { hits: number }>()
  for (let title of titles.slice(0, 2)) {
    for (let hit of await findSongs(title, artist)) {
      if (!hit.releaseId || !hit.album) continue
      let key = `${hit.album.toLowerCase()}|${(hit.albumArtist ?? '').toLowerCase()}`
      let entry = seen.get(key) ?? { id: hit.releaseId, title: hit.album, artist: hit.albumArtist, year: hit.year, tracks: null, hits: 0 }
      entry.hits++
      if (hit.year && (!entry.year || hit.year < entry.year)) entry.year = hit.year
      seen.set(key, entry)
    }
  }
  // Albums with both songs first.
  return [...seen.values()].sort((a, b) => b.hits - a.hits).map(({ hits: _, ...album }) => album)
}
