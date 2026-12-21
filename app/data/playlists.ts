import { inList, isNull } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { routes } from '../routes.ts'
import { coverHref } from './music.ts'
import { playlistSongs, playlists, songs, songTrash, users } from './tables.ts'
import type { Playlist, PlaylistSong, Song, User } from './tables.ts'
import { ulid } from './ulid.ts'

// Playlists: one's own ("just me": only its owner sees it) or shared (everyone on
// this TMS sees it and can add, take out and move songs; renaming, sharing and deleting stay with its owner).

export function playlistHref(id: string): string {
  return routes.musicPlaylists.show.href({ playlistId: id })
}

export function canSee(playlist: Playlist, user: User | null): boolean {
  return Boolean(playlist.shared) || playlist.owner_id === user?.id
}

// Adding, taking out and moving songs.
export function canChangeSongs(playlist: Playlist, user: User | null): boolean {
  return Boolean(user) && (Boolean(playlist.shared) || playlist.owner_id === user?.id)
}

// Renaming, sharing and deleting.
export function canManage(playlist: Playlist, user: User | null): boolean {
  return playlist.owner_id === user?.id
}

export interface PlaylistCard {
  playlist: Playlist
  owner: string | null
  count: number
  duration: number
  // Up to four different covers, for the mosaic.
  covers: string[]
}

// The playlists a user sees: their own first (newest change first), then the shared ones of others.
export async function visiblePlaylists(db: Database, user: User | null): Promise<PlaylistCard[]> {
  let all = (await db.findMany(playlists)).filter((playlist) => canSee(playlist, user))
  if (all.length === 0) return []
  let entries = await db.findMany(playlistSongs, { where: inList(playlistSongs.playlist_id, all.map((playlist) => playlist.id)), orderBy: ['position', 'asc'] })
  let songRows = entries.length ? await db.findMany(songs, { where: inList(songs.id, [...new Set(entries.map((entry) => entry.song_id))]) }) : []
  let songById = new Map(songRows.map((song) => [song.id, song]))
  let owners = new Map((await db.findMany(users)).map((owner) => [owner.id, owner.name]))
  let cards = all.map((playlist) => {
    let own = entries.filter((entry) => entry.playlist_id === playlist.id).flatMap((entry) => songById.get(entry.song_id) ?? [])
    return {
      playlist,
      owner: owners.get(playlist.owner_id) ?? null,
      count: own.length,
      duration: own.reduce((sum, song) => sum + Number(song.duration ?? 0), 0),
      covers: mosaic(own),
    }
  })
  let mine = (card: PlaylistCard) => (card.playlist.owner_id === user?.id ? 0 : 1)
  return cards.sort((a, b) => mine(a) - mine(b) || b.playlist.updated_at - a.playlist.updated_at)
}

// Covers of the first songs with different covers, up to four.
export function mosaic(list: Song[]): string[] {
  let found: string[] = []
  for (let song of list) {
    let href = coverHref(song)
    if (href && !found.includes(href)) found.push(href)
    if (found.length === 4) break
  }
  return found
}

export async function loadPlaylist(db: Database, id: string): Promise<{ playlist: Playlist; entries: (PlaylistSong & { song: Song })[] } | null> {
  let playlist = await db.find(playlists, id)
  if (!playlist) return null
  let entries = await db.findMany(playlistSongs, { where: { playlist_id: id }, orderBy: ['position', 'asc'] })
  let songRows = entries.length ? await db.findMany(songs, { where: inList(songs.id, [...new Set(entries.map((entry) => entry.song_id))]) }) : []
  // Songs deleted in TMS (in the trash) don't show; Put back brings them back.
  let trashed = songRows.some((song) => song.status === 'missing')
    ? new Set((await db.findMany(songTrash, { where: isNull(songTrash.gone_at) })).map((row) => row.song_id))
    : new Set<string | null>()
  let byId = new Map(songRows.filter((song) => !trashed.has(song.id)).map((song) => [song.id, song]))
  return { playlist, entries: entries.flatMap((entry) => (byId.get(entry.song_id) ? [{ ...entry, song: byId.get(entry.song_id)! }] : [])) }
}

// The playlist a user last added a song to, offered first in "Add to playlist".
export async function lastUsedPlaylist(db: Database, user: User): Promise<string | null> {
  let row = await db.findOne(playlistSongs, { where: { added_by: user.id }, orderBy: ['added_at', 'desc'] })
  return row?.playlist_id ?? null
}

// `id` and `at`: given when a change made on a phone away from home is applied (playlist-changes.ts).
export async function createPlaylist(db: Database, user: User, name: string, shared: boolean, id?: string, at?: number): Promise<Playlist> {
  let now = at ?? Date.now()
  let playlist = { id: id ?? ulid(now), name: name.trim().slice(0, 200), owner_id: user.id, shared, created_at: now, updated_at: now }
  await db.create(playlists, playlist)
  return playlist
}

// Adds songs at the end, in the order given.
export async function addToPlaylist(db: Database, playlistId: string, songIds: string[], user: User, entryIds?: string[], at?: number) {
  let last = await db.findOne(playlistSongs, { where: { playlist_id: playlistId }, orderBy: ['position', 'desc'] })
  let position = (last?.position ?? 0) + 1
  let now = at ?? Date.now()
  for (let [i, songId] of songIds.entries()) {
    await db.create(playlistSongs, { id: entryIds?.[i] ?? ulid(now), playlist_id: playlistId, song_id: songId, position: position++, added_by: user.id, added_at: now })
  }
  await db.update(playlists, playlistId, { updated_at: now })
}

export async function removeFromPlaylist(db: Database, entryId: string) {
  let entry = await db.find(playlistSongs, entryId)
  if (!entry) return
  await db.delete(playlistSongs, entryId)
  await db.update(playlists, entry.playlist_id, { updated_at: Date.now() })
}

// Moves a song to another place in its playlist (its new index, from 0), renumbering the rest.
export async function moveInPlaylist(db: Database, entryId: string, to: number) {
  let entry = await db.find(playlistSongs, entryId)
  if (!entry) return
  let rows = await db.findMany(playlistSongs, { where: { playlist_id: entry.playlist_id }, orderBy: ['position', 'asc'] })
  let order = rows.filter((row) => row.id !== entryId)
  order.splice(Math.max(0, Math.min(order.length, to)), 0, entry)
  await db.transaction(async (tx) => {
    for (let [i, row] of order.entries()) if (row.position !== i + 1) await tx.update(playlistSongs, row.id, { position: i + 1 })
  })
  await db.update(playlists, entry.playlist_id, { updated_at: Date.now() })
}

export async function updatePlaylist(db: Database, id: string, change: { name?: string; shared?: boolean }) {
  let fields: Partial<Playlist> = { updated_at: Date.now() }
  if (change.name !== undefined && change.name.trim()) fields.name = change.name.trim().slice(0, 200)
  if (change.shared !== undefined) fields.shared = change.shared
  await db.update(playlists, id, fields)
}

export async function deletePlaylist(db: Database, id: string) {
  await db.delete(playlists, id)
}
