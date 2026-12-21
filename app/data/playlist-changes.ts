import type { Database } from 'remix/data-table'

import { addToPlaylist, canChangeSongs, canManage, createPlaylist, deletePlaylist, moveInPlaylist, removeFromPlaylist, updatePlaylist } from './playlists.ts'
import { playlistSongs, playlists, songPlays, songs } from './tables.ts'
import type { User } from './tables.ts'
import { ulid } from './ulid.ts'

// Playlist changes, and songs played, away from home: the phone applies them to what it has, keeps them,
// and sends them to TMS when it's home again. They travel with the progress rows the app already keeps
// and sends (app/offline/router.tsx → the app's progress.json → /api/offline/progress): one row per change,
// its item_id "pl:<id>" so the app keeps every one (it keeps the newest row per item), in the order made.
// Ids made on the phone are kept by TMS, so later changes find their playlist and songs.
// Both sides' changes combine: songs added anywhere stay, songs taken out anywhere go,
// the newest rename wins.

export type PlaylistChange =
  | { kind: 'create'; playlistId: string; name: string; shared: boolean }
  | { kind: 'add'; playlistId: string; songIds: string[]; entryIds: string[] }
  | { kind: 'remove'; playlistId: string; entryId: string }
  | { kind: 'move'; playlistId: string; entryId: string; to: number }
  | { kind: 'update'; playlistId: string; name?: string; shared?: boolean }
  | { kind: 'delete'; playlistId: string }
  // A song played away from home (30 seconds, or to its end), for play history and "most played". playId is the
  // play's own id, so a play sent twice counts once. From the offline pages' player, or the app's own player
  // (a mix: one per song in it).
  | { kind: 'play'; playId: string; songId: string; at: number }

export interface ChangeRow {
  user_id: string
  item_id: string
  position: number
  finished: boolean
  updated_at: number
  change: PlaylistChange
}

export const CHANGE_PREFIX = 'pl:'

export function isChangeRow(row: { item_id?: unknown }): boolean {
  return typeof row.item_id === 'string' && row.item_id.startsWith(CHANGE_PREFIX)
}

// A change as a row for the app to keep and send.
export function changeRow(user: User, change: PlaylistChange): ChangeRow {
  let now = Date.now()
  return { user_id: user.id, item_id: `${CHANGE_PREFIX}${ulid(now)}`, position: 0, finished: false, updated_at: now, change }
}

// Applies one change. Anything it refers to that's gone (a deleted playlist, a song taken out meanwhile)
// is skipped, and so is what the user may not do.
export async function applyChange(db: Database, user: User, change: PlaylistChange, at = Date.now()) {
  if (change.kind === 'play') {
    if (!(await db.find(songs, change.songId)) || (await db.find(songPlays, change.playId))) return
    await db.create(songPlays, { id: change.playId, user_id: user.id, song_id: change.songId, played_at: Number(change.at) || at })
    return
  }
  if (change.kind === 'create') {
    if (await db.find(playlists, change.playlistId)) return
    await createPlaylist(db, user, change.name || 'Playlist', Boolean(change.shared), change.playlistId, at)
    return
  }
  let playlist = await db.find(playlists, change.playlistId)
  if (!playlist) return
  if (change.kind === 'add') {
    if (!canChangeSongs(playlist, user)) return
    let pairs: [string, string][] = []
    for (let [i, songId] of change.songIds.entries()) {
      let entryId = change.entryIds[i] ?? ulid(at)
      if (!(await db.find(songs, songId)) || (await db.find(playlistSongs, entryId))) continue
      pairs.push([songId, entryId])
    }
    if (pairs.length) await addToPlaylist(db, playlist.id, pairs.map(([songId]) => songId), user, pairs.map(([, entryId]) => entryId), at)
  } else if (change.kind === 'remove') {
    if (canChangeSongs(playlist, user)) await removeFromPlaylist(db, change.entryId)
  } else if (change.kind === 'move') {
    if (canChangeSongs(playlist, user) && (await db.find(playlistSongs, change.entryId))) await moveInPlaylist(db, change.entryId, change.to)
  } else if (change.kind === 'update') {
    if (canManage(playlist, user)) await updatePlaylist(db, playlist.id, { name: change.name, shared: change.shared })
  } else if (change.kind === 'delete') {
    if (canManage(playlist, user)) await deletePlaylist(db, playlist.id)
  }
}
