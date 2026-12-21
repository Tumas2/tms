import type { Database } from 'remix/data-table'

import { settings } from '../data/tables.ts'
import { gameKey } from './game-names.ts'
import { UserError } from './images.ts'
import { clearKeyProblem, noteKeyProblem } from './key-problems.ts'

// IGDB (igdb.com, Twitch's game database): game info and covers, like TMDB for films.
// It needs a Twitch app's Client ID and Secret (Manage › Online info); TMS gets
// a token with them, and asks at most about 3 times a second (IGDB allows 4).

const CLIENT_ID = 'igdb_client_id'
const CLIENT_SECRET = 'igdb_client_secret'

export interface IgdbSettings {
  clientId: string | null
  // Never shown again once saved.
  hasSecret: boolean
}

export async function igdbSettings(db: Database): Promise<IgdbSettings> {
  let clientId = (await db.find(settings, CLIENT_ID))?.value || null
  let secret = (await db.find(settings, CLIENT_SECRET))?.value || null
  return { clientId, hasSecret: Boolean(secret) }
}

async function keys(db: Database): Promise<{ clientId: string; secret: string } | null> {
  let clientId = (await db.find(settings, CLIENT_ID))?.value
  let secret = (await db.find(settings, CLIENT_SECRET))?.value
  return clientId && secret ? { clientId, secret } : null
}

let token: { clientId: string; value: string; expires: number } | null = null

async function getToken(clientId: string, secret: string): Promise<string> {
  if (token && token.clientId === clientId && token.expires > Date.now() + 60_000) return token.value
  let url = new URL('https://id.twitch.tv/oauth2/token')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('client_secret', secret)
  url.searchParams.set('grant_type', 'client_credentials')
  let response: Response
  try {
    response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(15_000) })
  } catch {
    throw new UserError("Couldn't reach Twitch (for IGDB). Is the server connected to the internet?")
  }
  if (response.status === 400 || response.status === 403) {
    noteKeyProblem('igdb', "IGDB (through Twitch) stopped accepting its Client ID and Secret, so games don't get their info.")
    throw new UserError("Twitch didn't accept the Client ID and Secret. Check them in Manage › Online info.")
  }
  if (!response.ok) throw new UserError(`Twitch answered with an error (${response.status}). Try again in a minute.`)
  clearKeyProblem('igdb')
  let body = (await response.json()) as { access_token: string; expires_in: number }
  token = { clientId, value: body.access_token, expires: Date.now() + body.expires_in * 1000 }
  return token.value
}

// Checks the Client ID and Secret with Twitch before saving them. Returns what's wrong, or null when saved.
export async function setIgdbKeys(db: Database, clientId: string | null, secret: string | null): Promise<string | null> {
  if (clientId === null) {
    await db.delete(settings, CLIENT_ID)
    await db.delete(settings, CLIENT_SECRET)
    token = null
    return null
  }
  let useSecret = secret || (await keys(db))?.secret
  if (!useSecret) return 'Paste the Client Secret too.'
  try {
    token = null
    await getToken(clientId, useSecret)
  } catch (error) {
    if (error instanceof UserError) return error.message
    throw error
  }
  await db.query(settings).upsert({ key: CLIENT_ID, value: clientId })
  await db.query(settings).upsert({ key: CLIENT_SECRET, value: useSecret })
  return null
}

// One request at a time, spaced out.
let last = 0
let chain: Promise<unknown> = Promise.resolve()

function spaced<T>(run: () => Promise<T>): Promise<T> {
  let next = chain.then(async () => {
    let wait = last + 340 - Date.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    last = Date.now()
    return run()
  })
  chain = next.catch(() => {})
  return next
}

async function query<T>(db: Database, endpoint: string, body: string): Promise<T> {
  let saved = await keys(db)
  if (!saved) throw new UserError('Add the IGDB Client ID and Secret in Manage › Online info first.')
  let bearer = await getToken(saved.clientId, saved.secret)
  return spaced(async () => {
    let response: Response
    try {
      response = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
        method: 'POST',
        headers: { 'Client-ID': saved.clientId, Authorization: `Bearer ${bearer}`, Accept: 'application/json' },
        body,
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new UserError("Couldn't reach IGDB. Is the server connected to the internet?")
    }
    if (response.status === 401) {
      token = null
      throw new UserError("IGDB didn't accept the login. Check the keys in Manage › Online info.")
    }
    if (response.status === 429) throw new UserError('IGDB asks us to slow down. Trying again later.')
    if (!response.ok) throw new UserError(`IGDB answered with an error (${response.status}).`)
    return (await response.json()) as T
  })
}

export interface IgdbGame {
  id: number
  name: string
  year: number | null
  summary: string | null
  genres: string[]
  cover: string | null
  // A wide picture for the game's page: artwork, else a screenshot.
  banner: string | null
  // The consoles it came out on, short names ("GBC", "GBA").
  platforms: string[]
  // Its other names: regional, translated and alternative titles (not the main name).
  otherNames: string[]
}

interface RawGame {
  id: number
  name: string
  first_release_date?: number
  summary?: string
  genres?: { name: string }[]
  cover?: { image_id: string }
  artworks?: { image_id: string }[]
  screenshots?: { image_id: string }[]
  platforms?: { abbreviation?: string; name: string }[]
  alternative_names?: { name: string }[]
  game_localizations?: { name?: string }[]
}

const FIELDS = 'fields name,first_release_date,summary,genres.name,cover.image_id,artworks.image_id,screenshots.image_id,platforms.abbreviation,platforms.name,alternative_names.name,game_localizations.name;'

function toGame(raw: RawGame): IgdbGame {
  return {
    id: raw.id,
    name: raw.name,
    year: raw.first_release_date ? new Date(raw.first_release_date * 1000).getUTCFullYear() : null,
    summary: raw.summary ?? null,
    genres: (raw.genres ?? []).map((genre) => genre.name),
    cover: raw.cover?.image_id ?? null,
    banner: raw.artworks?.[0]?.image_id ?? raw.screenshots?.[0]?.image_id ?? null,
    platforms: (raw.platforms ?? []).map((platform) => platform.abbreviation ?? platform.name),
    otherNames: distinctNames([...(raw.alternative_names ?? []), ...(raw.game_localizations ?? [])].map((entry) => entry.name ?? ''), [raw.name]),
  }
}

// Names without blanks or repeats (by letters and digits), leaving out the ones in `except`.
export function distinctNames(names: string[], except: string[] = []): string[] {
  let seen = new Set(except.map(gameKey))
  let kept: string[] = []
  for (let name of names.map((n) => n.trim())) {
    let key = gameKey(name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    kept.push(name)
  }
  return kept
}

// The title for a copy: of the game's names on IGDB, the one closest to the copy's own
// (the tidied file name), so a European "Metal Gear Solid" isn't renamed to the Japanese main name
// "Metal Gear: Ghost Babel". The main name when none is close.
export function nameForCopy(copyTitle: string, found: Pick<IgdbGame, 'name' | 'otherNames'>): string {
  let best = found.name
  let bestScore = titleScore(copyTitle, found.name)
  for (let name of found.otherNames) {
    let score = titleScore(copyTitle, name)
    if (score > bestScore) {
      best = name
      bestScore = score
    }
  }
  return bestScore >= 0.75 ? best : found.name
}

function quoted(text: string): string {
  return `"${text.replace(/["\\]/g, ' ')}"`
}

export async function searchGames(db: Database, title: string, platforms: number[]): Promise<IgdbGame[]> {
  let where = platforms.length ? ` where platforms = (${platforms.join(',')});` : ''
  let raw = await query<RawGame[]>(db, 'games', `search ${quoted(title)}; ${FIELDS}${where} limit 10;`)
  return raw.map(toGame)
}

// One game by its IGDB id (Find online's choice).
export async function getGame(db: Database, id: number): Promise<IgdbGame | null> {
  let raw = await query<RawGame[]>(db, 'games', `${FIELDS} where id = ${Math.trunc(id)};`)
  return raw[0] ? toGame(raw[0]) : null
}

// How alike two titles are, 0–1: the same letters and digits count fully; else shared words.
export function titleScore(a: string, b: string): number {
  let ka = gameKey(a)
  let kb = gameKey(b)
  if (!ka || !kb) return 0
  if (ka === kb) return 1
  let words = (text: string) => new Set(text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))
  let wa = words(a)
  let wb = words(b)
  let shared = [...wa].filter((word) => wb.has(word)).length
  return shared / Math.max(wa.size, wb.size)
}

// The game a title most likely is, or null when nothing is close enough.
export async function findGame(db: Database, title: string, platforms: number[]): Promise<IgdbGame | null> {
  let results = await searchGames(db, title, platforms)
  let best = results
    .map((game) => ({ game, score: titleScore(title, game.name) }))
    .sort((a, b) => b.score - a.score)[0]
  return best && best.score >= 0.75 ? best.game : null
}

// A picture from IGDB: "cover_big_2x" (528 wide) for covers, "1080p" for banners.
export async function downloadIgdbImage(imageId: string, size: 'cover_big_2x' | '1080p'): Promise<File> {
  let response = await fetch(`https://images.igdb.com/igdb/image/upload/t_${size}/${imageId}.jpg`, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new UserError(`Couldn't download the picture from IGDB (${response.status}).`)
  return new File([await response.arrayBuffer()], `${imageId}.jpg`, { type: 'image/jpeg' })
}
