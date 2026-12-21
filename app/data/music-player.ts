import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { routes } from '../routes.ts'
import type { AudioSession } from '../ui/public/player-store.ts'
import { buildSongSession, compareSongs, coverHref, songPlayable } from './music.ts'
import { musicQueue, musicStates, playlistSongs, playlists, songPlays, songs } from './tables.ts'
import type { MusicRepeat, MusicState, Song, User } from './tables.ts'
import { ulid } from './ulid.ts'

// Playing music. Each user has one music_state row: the list music plays from
// (all music, an album, an artist, a search…), that list's song ids in play order (shuffled or not), and
// the song playing with its position. The queue (music_queue) plays before the rest of the list. All of it
// is on the server, so another device continues where this one stopped, and the player asks the server
// for the next song when one ends.

// --- Lists ---

// A list's name in URLs and forms: 'all', 'recent', 'album:<album artist>/<album>', 'artist:<name>',
// 'search:<words>', 'playlist:<id>' or 'song:<id>' (the parts URI-encoded).
export function albumList(artist: string | null, album: string): string {
  return `album:${encodeURIComponent(artist ?? '')}/${encodeURIComponent(album)}`
}
export function artistList(name: string): string {
  return `artist:${encodeURIComponent(name)}`
}

// Whose album it is: its album artist, else the song's artist.
export function albumArtist(song: Song): string | null {
  return song.album_artist ?? song.artist
}

export function albumHref(artist: string | null, album: string): string {
  return `${routes.musicPages.album.href()}?${new URLSearchParams({ artist: artist ?? '', album })}`
}
export function artistHref(name: string): string {
  return `${routes.musicPages.artist.href()}?${new URLSearchParams({ name })}`
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').toLocaleLowerCase() === (b ?? '').toLocaleLowerCase()

// An artist's own songs: theirs by name, or on an album that's theirs.
export function byArtist(song: Song, name: string): boolean {
  return same(song.artist, name) || same(song.album_artist, name)
}

// Songs of theirs that live under someone else as a remix (the tidy names them "Artist - Title (… Remix)").
export function remixedByOthers(song: Song, name: string): boolean {
  return !byArtist(song, name) && song.title.toLocaleLowerCase().startsWith(`${name.toLocaleLowerCase()} - `)
}

// As the search does (app/data/search.ts): case and accents ignored, every word found somewhere.
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function matchesSearch(song: Song, words: string[]): boolean {
  let text = fold([song.title, song.artist, song.album, song.album_artist].filter(Boolean).join(' '))
  return words.every((word) => text.includes(word))
}

export function searchWords(query: string): string[] {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))]
}

export interface ResolvedList {
  songs: Song[]
  label: string
  href: string | null
}

// The songs of a list, in their own order (an album by track, the rest by artist, album and track).
export async function resolveList(db: Database, list: string): Promise<ResolvedList | null> {
  let all = (await db.findMany(songs, { where: { status: 'ok' } })).filter(songPlayable).sort(compareSongs)
  let [kind, ...rest] = list.split(':')
  let value = rest.join(':')
  if (kind === 'all') return { songs: all, label: 'All music', href: routes.musicPages.songs.href() }
  if (kind === 'recent') {
    let recent = [...all].sort((a, b) => b.created_at - a.created_at).slice(0, 50)
    return { songs: recent, label: 'Recently added', href: routes.musicPages.index.href() }
  }
  if (kind === 'album') {
    let slash = value.indexOf('/')
    if (slash < 0) return null
    let artist = decodeURIComponent(value.slice(0, slash))
    let album = decodeURIComponent(value.slice(slash + 1))
    let found = all.filter((song) => same(song.album, album) && same(albumArtist(song), artist))
    return found.length ? { songs: found, label: album, href: albumHref(artist, album) } : null
  }
  if (kind === 'artist') {
    let name = decodeURIComponent(value)
    let found = all.filter((song) => byArtist(song, name))
    return found.length ? { songs: found, label: name, href: artistHref(name) } : null
  }
  if (kind === 'search') {
    let query = decodeURIComponent(value)
    let words = searchWords(query)
    let found = all.filter((song) => matchesSearch(song, words))
    return { songs: found, label: `“${query}”`, href: `${routes.musicPages.songs.href()}?${new URLSearchParams({ q: query })}` }
  }
  if (kind === 'playlist') {
    let playlist = await db.find(playlists, value)
    if (!playlist) return null
    let entries = await db.findMany(playlistSongs, { where: { playlist_id: value }, orderBy: ['position', 'asc'] })
    let byId = new Map(all.map((song) => [song.id, song]))
    return { songs: entries.flatMap((entry) => byId.get(entry.song_id) ?? []), label: playlist.name, href: routes.musicPlaylists.show.href({ playlistId: playlist.id }) }
  }
  if (kind === 'song') {
    let song = all.find((one) => one.id === value)
    return song ? { songs: [song], label: song.title, href: null } : null
  }
  return null
}

function shuffled<T>(items: T[]): T[] {
  let copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

// --- The state ---

export async function loadState(db: Database, userId: string): Promise<MusicState | null> {
  return db.find(musicStates, userId)
}

function ids(state: MusicState): string[] {
  try {
    return JSON.parse(state.song_ids) as string[]
  } catch {
    return []
  }
}

// The session for the song the state is on, with the list's details for the player.
async function sessionFor(db: Database, user: User, state: MusicState, at: number | null): Promise<AudioSession | null> {
  let song = state.song_id ? await db.find(songs, state.song_id) : null
  if (!song) return null
  return buildSongSession(song, user, {
    at,
    music: { label: state.label, href: state.href, shuffle: Boolean(state.shuffle), repeat: state.repeat },
  })
}

async function saveState(db: Database, userId: string, fields: Omit<MusicState, 'user_id' | 'updated_at'>): Promise<MusicState> {
  let row = { user_id: userId, ...fields, updated_at: Date.now() }
  await db.query(musicStates).upsert(row)
  return row
}

// Starts a list: at a song of it, or from the start; shuffled (a new order each time) or not.
export async function playList(db: Database, user: User, list: string, options: { songId?: string | null; shuffle?: boolean }): Promise<AudioSession | null> {
  let resolved = await resolveList(db, list)
  if (!resolved || resolved.songs.length === 0) return null
  let old = await loadState(db, user.id)
  let order = resolved.songs.map((song) => song.id)
  let start = options.songId && order.includes(options.songId) ? options.songId : null
  if (options.shuffle) {
    order = shuffled(order)
    // The song pressed plays first, then the rest at random.
    if (start) order = [start, ...order.filter((id) => id !== start)]
  }
  let at = start ? order.indexOf(start) : 0
  let state = await saveState(db, user.id, {
    list,
    label: resolved.label,
    href: resolved.href,
    song_ids: JSON.stringify(order),
    at,
    song_id: order[at],
    position: 0,
    shuffle: Boolean(options.shuffle),
    repeat: old?.repeat ?? 'off',
    counted: false,
  })
  return sessionFor(db, user, state, null)
}

// The song after this one: the queue's first, else the list's next (around again with repeat all; the
// same song again with repeat one, when it ended by itself). Null at the end of the list.
export async function nextSong(db: Database, user: User, options: { ended: boolean }): Promise<AudioSession | null> {
  let state = await loadState(db, user.id)
  if (!state) return null
  if (options.ended && state.repeat === 'one' && state.song_id) {
    let again = await saveState(db, user.id, { ...state, position: 0, counted: false })
    return sessionFor(db, user, again, null)
  }
  let queued = await db.findOne(musicQueue, { where: { user_id: user.id }, orderBy: ['position', 'asc'] })
  if (queued) {
    await db.delete(musicQueue, queued.id)
    let fromQueue = await saveState(db, user.id, { ...state, song_id: queued.song_id, position: 0, counted: false })
    return sessionFor(db, user, fromQueue, null)
  }
  let order = ids(state)
  let at = state.at + 1
  if (at >= order.length) {
    if (state.repeat !== 'all' || order.length === 0) {
      // The end: the next Continue starts the list's first song again.
      await saveState(db, user.id, { ...state, position: 0 })
      return null
    }
    at = 0
  }
  let moved = await saveState(db, user.id, { ...state, at, song_id: order[at], position: 0, counted: false })
  return sessionFor(db, user, moved, null)
}

// The song before this one in the list (the player itself goes back to the start of a song first).
export async function previousSong(db: Database, user: User): Promise<AudioSession | null> {
  let state = await loadState(db, user.id)
  if (!state) return null
  let order = ids(state)
  if (order.length === 0) return sessionFor(db, user, state, 0)
  let at = state.at - 1
  if (at < 0) at = state.repeat === 'all' ? order.length - 1 : 0
  let moved = await saveState(db, user.id, { ...state, at, song_id: order[at], position: 0, counted: false })
  return sessionFor(db, user, moved, null)
}

// Shuffle on (a new order every time, the song playing staying where it is), off (the list's own order),
// and repeat off / all / one.
export async function setMode(db: Database, user: User, change: { shuffle?: boolean; repeat?: MusicRepeat }): Promise<MusicState | null> {
  let state = await loadState(db, user.id)
  if (!state) return null
  let next = { ...state }
  if (change.repeat) next.repeat = change.repeat
  if (change.shuffle !== undefined) {
    let resolved = await resolveList(db, state.list)
    let order = resolved ? resolved.songs.map((song) => song.id) : ids(state)
    let current = ids(state)[state.at] ?? state.song_id
    if (change.shuffle) {
      order = shuffled(order)
      if (current) order = [current, ...order.filter((id) => id !== current)]
    }
    next.song_ids = JSON.stringify(order)
    next.at = Math.max(0, current ? order.indexOf(current) : 0)
    next.shuffle = change.shuffle
  }
  let { user_id: _, updated_at: __, ...fields } = next
  return saveState(db, user.id, fields)
}

// Where the user is in the song playing (sent by the player, or the phone's own player). A song counts as
// played once it has played 30 seconds, or to its end.
// Away from home, the offline pages are told of each play too, to keep it for TMS (app/offline/entry.tsx).
let playListener: ((play: { playId: string; userId: string; songId: string; at: number }) => void) | null = null
export function onSongPlayed(listener: typeof playListener) {
  playListener = listener
}

export async function saveSongPosition(db: Database, userId: string, songId: string, position: number, finished: boolean, updatedAt = Date.now()) {
  let state = await loadState(db, userId)
  let count = async () => {
    let playId = ulid()
    await db.create(songPlays, { id: playId, user_id: userId, song_id: songId, played_at: updatedAt })
    playListener?.({ playId, userId, songId, at: updatedAt })
  }
  if (!state || state.song_id !== songId) {
    if (finished) await count()
    return
  }
  if (updatedAt < state.updated_at - 60_000) return
  let counted = state.counted
  if (!counted && (finished || position >= 30)) {
    await count()
    counted = true
  }
  await db.update(musicStates, userId, { position: finished ? 0 : position, counted, updated_at: Date.now() })
}

// Continue: the song the user was on, where they were (on this device or another).
export async function continueMusic(db: Database, user: User): Promise<AudioSession | null> {
  let state = await loadState(db, user.id)
  if (!state) return null
  return sessionFor(db, user, state, Number(state.position))
}

// Jumps to a song further down the list (from the queue panel); the list carries on from there.
export async function jumpTo(db: Database, user: User, at: number): Promise<AudioSession | null> {
  let state = await loadState(db, user.id)
  if (!state) return null
  let order = ids(state)
  if (!Number.isInteger(at) || at < 0 || at >= order.length) return null
  let moved = await saveState(db, user.id, { ...state, at, song_id: order[at], position: 0, counted: false })
  return sessionFor(db, user, moved, null)
}

// --- The queue ---

export async function addToQueue(db: Database, userId: string, songIds: string[], mode: 'next' | 'end') {
  let rows = await db.findMany(musicQueue, { where: { user_id: userId }, orderBy: ['position', 'asc'] })
  let first = rows[0]?.position ?? 0
  let last = rows.at(-1)?.position ?? 0
  let now = Date.now()
  for (let [i, songId] of songIds.entries()) {
    let position = mode === 'next' ? first - songIds.length + i : last + 1 + i
    await db.create(musicQueue, { id: ulid(now), user_id: userId, song_id: songId, position, added_at: now })
  }
}

export async function removeFromMusicQueue(db: Database, userId: string, id: string) {
  let row = await db.find(musicQueue, id)
  if (row?.user_id === userId) await db.delete(musicQueue, id)
}

export async function clearMusicQueue(db: Database, userId: string) {
  await db.deleteMany(musicQueue, { where: { user_id: userId } })
}

// Plays a queued song now (from the queue panel); the rest of the queue stays.
export async function playQueued(db: Database, user: User, id: string): Promise<AudioSession | null> {
  let row = await db.find(musicQueue, id)
  if (!row || row.user_id !== user.id) return null
  await db.delete(musicQueue, id)
  let state = await loadState(db, user.id)
  let fields = state
    ? { ...state, song_id: row.song_id, position: 0, counted: false }
    : { list: 'song:', label: 'Your queue', href: null, song_ids: '[]', at: -1, song_id: row.song_id, position: 0, shuffle: false, repeat: 'off' as const, counted: false }
  let { user_id: _, updated_at: __, ...rest } = fields as MusicState
  return sessionFor(db, user, await saveState(db, user.id, rest), null)
}

export interface QueueSong {
  // The queue row's id (to remove or play it); null for songs coming from the list.
  queueId: string | null
  // A song coming from the list: where it is in the list's order (to jump to it).
  at?: number
  songId: string
  title: string
  artist: string | null
  cover: string | null
}

export interface MusicQueueView {
  // What music is on (playing or paused), or null before anything was played.
  now: (QueueSong & { position: number; duration: number; label: string; href: string | null; shuffle: boolean; repeat: MusicRepeat }) | null
  queue: QueueSong[]
  // The next ones from the list, after the queue (25 at first; the panel can ask for more).
  then: QueueSong[]
  // How many more the list has after those.
  more: number
}

function queueSong(song: Song, queueId: string | null): QueueSong {
  return { queueId, songId: song.id, title: song.title, artist: song.artist, cover: coverHref(song) }
}

export async function loadMusicQueue(db: Database, userId: string, count = 25): Promise<MusicQueueView> {
  let state = await loadState(db, userId)
  let rows = await db.findMany(musicQueue, { where: { user_id: userId }, orderBy: ['position', 'asc'] })
  let order = state ? ids(state) : []
  // The next ones from the list, with their places in it (around again with repeat all).
  let places: number[] = []
  let left = state ? (state.repeat === 'all' ? order.length - 1 : Math.max(0, order.length - state.at - 1)) : 0
  if (state) {
    for (let i = state.at + 1; i < order.length && places.length < count; i++) places.push(i)
    for (let i = 0; state.repeat === 'all' && i < state.at && places.length < count; i++) places.push(i)
  }
  let upcoming = places.map((i) => order[i])
  let wanted = [...new Set([...rows.map((row) => row.song_id), ...upcoming, ...(state?.song_id ? [state.song_id] : [])])]
  let found = wanted.length ? await db.findMany(songs, { where: inList(songs.id, wanted) }) : []
  let byId = new Map(found.map((song) => [song.id, song]))
  let current = state?.song_id ? byId.get(state.song_id) : undefined
  return {
    now:
      state && current
        ? {
            ...queueSong(current, null),
            position: Number(state.position),
            duration: Number(current.duration ?? 0),
            label: state.label,
            href: state.href,
            shuffle: Boolean(state.shuffle),
            repeat: state.repeat,
          }
        : null,
    queue: rows.flatMap((row) => (byId.get(row.song_id) ? [queueSong(byId.get(row.song_id)!, row.id)] : [])),
    then: places.flatMap((i) => (byId.get(order[i]) ? [{ ...queueSong(byId.get(order[i])!, null), at: i }] : [])),
    more: Math.max(0, left - places.length),
  }
}

// One song by its id (after a reload, the player asks for the song it had): with its list's details when
// it's the song the user's music is on.
export async function songSession(db: Database, user: User | null, song: Song, at: number | null): Promise<AudioSession | null> {
  let state = user ? await loadState(db, user.id) : null
  if (user && state?.song_id === song.id) return sessionFor(db, user, state, at)
  return buildSongSession(song, user, { at })
}

// Away from home the app's player can't ask a server for the next song, so the list goes to it as one
// long "mix": the song playing, the queue, then the rest of the list (around again with repeat all), each
// song a part and a chapter, so it plays on with the screen off and the notification shows the song.
export async function mixSession(db: Database, user: User): Promise<AudioSession | null> {
  let state = await loadState(db, user.id)
  if (!state?.song_id) return null
  let order = ids(state)
  let queued = await db.findMany(musicQueue, { where: { user_id: user.id }, orderBy: ['position', 'asc'] })
  let wanted = [state.song_id, ...queued.map((row) => row.song_id)]
  for (let i = state.at + 1; i < order.length && wanted.length < 200; i++) wanted.push(order[i])
  for (let i = 0; state.repeat === 'all' && i <= state.at && wanted.length < 200; i++) wanted.push(order[i])
  let found = await db.findMany(songs, { where: inList(songs.id, [...new Set(wanted)]) })
  let byId = new Map(found.filter(songPlayable).map((song) => [song.id, song]))
  let list = wanted.flatMap((id) => byId.get(id) ?? [])
  if (list.length === 0) return null
  let first = buildSongSession(list[0], user, { music: { label: state.label, href: state.href, shuffle: Boolean(state.shuffle), repeat: state.repeat } })
  if (!first) return null
  let offset = 0
  // songId: which song each chapter is, so the app's player can tell TMS which songs were played.
  let chapters = list.map((song) => {
    let chapter = { start: offset, title: [song.title, song.artist].filter(Boolean).join(' · '), songId: song.id }
    offset += Number(song.duration ?? 0)
    return chapter
  })
  return {
    ...first,
    title: state.label,
    subtitle: null,
    parts: list.map((song) => ({ src: routes.musicPages.audio.href({ songId: song.id }), duration: Number(song.duration ?? 0) })),
    chapters,
    startPosition: Number(state.position) > 0 && Number(state.position) < Number(list[0].duration ?? 0) - 2 ? Number(state.position) : 0,
    mix: true,
  }
}
