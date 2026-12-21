import type { Database } from 'remix/data-table'

import { routes } from '../routes.ts'
import type { AudioSession } from '../ui/public/player-store.ts'
import { BROWSER_AUDIO } from './audio.ts'
import { songs } from './tables.ts'
import type { Song, User } from './tables.ts'

// Music: what the pages and the player need from the song index.

// Every song that's there, by artist, album and track.
export async function loadSongs(db: Database): Promise<Song[]> {
  let rows = await db.findMany(songs, { where: { status: 'ok' } })
  return rows.sort(compareSongs)
}

export function compareSongs(a: Song, b: Song): number {
  let text = (x: string | null, y: string | null) => (x ?? '￿').localeCompare(y ?? '￿', undefined, { sensitivity: 'base', numeric: true })
  return (
    text(a.album_artist ?? a.artist, b.album_artist ?? b.artist) ||
    text(a.album, b.album) ||
    (a.disc ?? 0) - (b.disc ?? 0) ||
    (a.track ?? 0) - (b.track ?? 0) ||
    text(a.title, b.title)
  )
}

// Files browsers can't play (WMA, ALAC…) get an AAC copy (app/media/music-scan.ts).
export function convertNeeded(codec: string | null): boolean {
  return !BROWSER_AUDIO.has(codec ?? '')
}

// Plays as it is, or its AAC copy is ready.
export function songPlayable(song: Song): boolean {
  return !convertNeeded(song.codec) || song.convert_status === 'done'
}

export function coverHref(song: Song): string | null {
  return song.cover ? routes.musicPages.cover.href({ name: song.cover }) : null
}

// What the player needs to play one song. Null while its playable copy isn't ready.
export function buildSongSession(
  song: Song,
  user: User | null,
  options: { at?: number | null; music?: AudioSession['music'] } = {},
): AudioSession | null {
  if (!songPlayable(song) || song.status !== 'ok') return null
  let duration = Number(song.duration ?? 0)
  // The bar links to the song's album, else its artist (songs have no play page of their own).
  let artist = song.album_artist ?? song.artist
  let href = song.album
    ? `${routes.musicPages.album.href()}?${new URLSearchParams({ artist: artist ?? '', album: song.album })}`
    : artist
      ? `${routes.musicPages.artist.href()}?${new URLSearchParams({ name: artist })}`
      : routes.musicPages.index.href()
  return {
    itemId: song.id,
    kind: 'song',
    title: song.title,
    subtitle: song.artist,
    cover: coverHref(song),
    itemHref: href,
    watchHref: href,
    parts: [{ src: routes.musicPages.audio.href({ songId: song.id }), duration }],
    chapters: [],
    startPosition: options.at && options.at > 0 && options.at < duration - 2 ? options.at : 0,
    // Where the user is in their music, and plays (see music-player.ts).
    progressUrl: user ? routes.musicPages.position.href({ songId: song.id }) : null,
    userId: user?.id ?? null,
    restart: Boolean(options.at && options.at > 0),
    nextItemId: null,
    music: options.music,
  }
}

export function formatLength(seconds: number | null): string {
  if (!seconds || !Number.isFinite(Number(seconds))) return ''
  let total = Math.round(Number(seconds))
  let h = Math.floor(total / 3600)
  let m = Math.floor((total % 3600) / 60)
  let s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}
