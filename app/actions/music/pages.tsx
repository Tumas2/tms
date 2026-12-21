import type { Handle, RemixNode } from 'remix/component'
import { inList } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import {
  addToQueue,
  albumArtist,
  albumHref,
  albumList,
  artistHref,
  artistList,
  byArtist,
  clearMusicQueue,
  continueMusic,
  jumpTo,
  loadMusicQueue,
  mixSession,
  loadState,
  matchesSearch,
  nextSong,
  playList,
  playQueued,
  previousSong,
  remixedByOthers,
  removeFromMusicQueue,
  resolveList,
  saveSongPosition,
  searchWords,
  setMode,
} from '../../data/music-player.ts'
import { compareSongs, coverHref, formatLength, loadSongs, songPlayable } from '../../data/music.ts'
import { formatSize } from '../../ui/format.ts'
import { musicRepeats, songPlays, songs } from '../../data/tables.ts'
import type { MusicRepeat, Song } from '../../data/tables.ts'
import { routes } from '../../routes.ts'
import { Card, Cover, DragHandle, MoreMenu } from '../../ui/cards.tsx'
import { MoreSongs, MusicContinue, MusicPlay } from '../../ui/public/music-ui.tsx'
import { PhoneDownloadAll } from '../../ui/public/downloads.tsx'
import { Document } from '../document.tsx'
import { visiblePlaylists } from '../../data/playlists.ts'
import { PlaylistTile } from './playlists.tsx'

// Music's pages: For you, Songs, Albums and Artists, an album's and an artist's page, and the
// player's music actions (JSON, app/data/music-player.ts). No server-only code: away from home the app runs
// these against what's downloaded (app/offline/router.tsx). The song files and covers are served by
// controller.tsx on the server.

export type Tab = 'home' | 'songs' | 'albums' | 'artists' | 'playlists'

export function MusicTabs(handle: Handle<{ active: Tab | null }>) {
  return () => {
    let { active } = handle.props
    let tab = (key: Tab, label: string, href: string) => (
      <a href={href} aria-current={active === key ? 'page' : undefined}>
        {label}
      </a>
    )
    return (
      <div class="music-bar">
        <nav aria-label="Music" class="segmented scroll-row">
          {tab('home', 'For you', routes.musicPages.index.href())}
          {tab('songs', 'Songs', routes.musicPages.songs.href())}
          {tab('albums', 'Albums', routes.musicPages.albums.href())}
          {tab('artists', 'Artists', routes.musicPages.artists.href())}
          {tab('playlists', 'Playlists', routes.musicPlaylists.index.href())}
        </nav>
      </div>
    )
  }
}

// One song in a list: plays the list from this song; its menu queues it or goes to its artist or album.
// Why a song can't be played (yet).
export function unplayable(song: Song): string {
  if (song.convert_status !== 'failed') return 'Getting it ready to play…'
  return song.convert_error === 'copy-protected' ? "Copy-protected, can't be played" : "Can't be played"
}

export function SongRow(
  handle: Handle<{
    song: Song
    list: string
    back: string
    hasUser: boolean
    number?: number | null
    hideAlbum?: boolean
    menu?: RemixNode
    // Dragging to reorder (with DragList after the list): the row's id, and a grip.
    dragId?: string
    // The cover next to the number too (playlists; on an album every song has the same one).
    withCover?: boolean
    key?: string
  }>,
) {
  return () => {
    let { song, list, back, hasUser, number, hideAlbum, menu, dragId, withCover } = handle.props
    let playable = songPlayable(song)
    let artist = albumArtist(song)
    let queueForm = (mode: 'next' | 'end', label: string) => (
      <form method="post" data-offline="yes" action={routes.musicPages.queueAdd.href()} data-rmx-reset-scroll="false">
        <input type="hidden" name="song" value={song.id} />
        <input type="hidden" name="mode" value={mode} />
        <input type="hidden" name="return_to" value={back} />
        <button type="submit">{label}</button>
      </form>
    )
    return (
      <li class={['row with-thumb song-row', withCover && number !== undefined ? 'num-and-cover' : '', playable ? '' : 'dim'].filter(Boolean).join(' ')} data-id={dragId}>
        {dragId && <DragHandle offline />}
        {number !== undefined && <span class="row-num">{number ?? ''}</span>}
        {(number === undefined || withCover) && (
          <span class="row-thumb">
            <Cover title={song.album ?? song.title} shape="square" imageUrl={coverHref(song)} />
          </span>
        )}
        <span class="row-main">
          <strong>{song.title}</strong>
          <span class="muted">
            {song.artist ? <a href={artistHref(song.artist)}>{song.artist}</a> : 'Unknown artist'}
            {!hideAlbum && song.album && (
              <>
                {' · '}
                <a href={albumHref(artist, song.album)}>{song.album}</a>
              </>
            )}
          </span>
          {!playable && <span class="row-status">{unplayable(song)}</span>}
        </span>
        <span class="row-side">
          <span class="row-length">{formatLength(Number(song.duration ?? 0))}</span>
          {playable && <MusicPlay list={list} songId={song.id} title={song.title} />}
          <MoreMenu label={`More for ${song.title}`}>
            {hasUser && playable && queueForm('next', 'Play next')}
            {hasUser && playable && queueForm('end', 'Add to queue')}
            {hasUser && <a href={`${routes.musicPlaylists.pick.href()}?${new URLSearchParams({ song: song.id, return_to: back })}`}>Add to playlist…</a>}
            {menu}
            <a href={`${routes.musicEdit.song.index.href({ songId: song.id })}?${new URLSearchParams({ return_to: back })}`}>Edit song info…</a>
            {song.artist && <a href={artistHref(song.artist)}>Go to {song.artist}</a>}
            {song.album && <a href={albumHref(artist, song.album)}>Go to {song.album}</a>}
          </MoreMenu>
        </span>
      </li>
    )
  }
}

// Play, Shuffle and Add to queue for a whole list.
export function ListActions(handle: Handle<{ list: string; title: string; back: string; hasUser: boolean; children?: RemixNode }>) {
  return () => {
    let { list, title, back, hasUser, children } = handle.props
    return (
      <div class="actions">
        <MusicPlay list={list} title={title} text="Play" class="button primary big" />
        <MusicPlay list={list} title={title} text="Shuffle" shuffle class="button big" />
        {hasUser && (
          <form method="post" data-offline="yes" action={routes.musicPages.queueAdd.href()} data-rmx-reset-scroll="false">
            <input type="hidden" name="list" value={list} />
            <input type="hidden" name="mode" value="end" />
            <input type="hidden" name="return_to" value={back} />
            <button type="submit" class="button big">
              Add to queue
            </button>
          </form>
        )}
        {hasUser && !list.startsWith('playlist:') && (
          <a href={`${routes.musicPlaylists.pick.href()}?${new URLSearchParams({ list, return_to: back })}`} class="button big">
            Add to playlist
          </a>
        )}
        {children}
      </div>
    )
  }
}

interface Album {
  artist: string | null
  album: string
  songs: Song[]
}

function albumsOf(list: Song[]): Album[] {
  let byKey = new Map<string, Album>()
  for (let song of list) {
    if (!song.album) continue
    let artist = albumArtist(song)
    let key = `${(artist ?? '').toLowerCase()}\u0000${song.album.toLowerCase()}`
    let album = byKey.get(key) ?? { artist, album: song.album, songs: [] }
    album.songs.push(song)
    byKey.set(key, album)
  }
  return [...byKey.values()].sort(
    (a, b) => (a.artist ?? '').localeCompare(b.artist ?? '', undefined, { sensitivity: 'base' }) || a.album.localeCompare(b.album, undefined, { sensitivity: 'base' }),
  )
}

function AlbumCard(handle: Handle<{ album: Album }>) {
  return () => {
    let { album } = handle.props
    let year = album.songs.find((song) => song.year)?.year
    let cover = album.songs.find((song) => song.cover)
    return (
      <Card href={albumHref(album.artist, album.album)} title={album.album} sub={[album.artist, year].filter(Boolean).join(' · ')}>
        <Cover title={album.album} shape="square" imageUrl={cover ? coverHref(cover) : null} />
      </Card>
    )
  }
}

export function totalLength(list: Song[]): string {
  let seconds = list.reduce((sum, song) => sum + Number(song.duration ?? 0), 0)
  let hours = Math.floor(seconds / 3600)
  let minutes = Math.round((seconds % 3600) / 60)
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`
}

export function count(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`
}

function shuffledSample<T>(items: T[], n: number): T[] {
  let copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy.slice(0, n)
}

function NoMusic() {
  return () => (
    <p class="muted">
      Nothing here yet. Add a Music folder in <a href={routes.manage.libraries.index.href()}>Manage › Libraries</a>; its songs show up by themselves.
    </p>
  )
}

// How many songs the Songs page shows at a time.
const SONGS_PART = 100

const json = (body: unknown) => Response.json(body, { headers: { 'Cache-Control': 'no-store' } })

export const musicPages = createController(routes.musicPages, {
  actions: {
    // For you: Continue, shuffle everything, something random, recently added, your most played.
    async index(context) {
      let list = await loadSongs(context.db)
      let user = context.user
      let here = routes.musicPages.index.href()
      let state = user ? await loadState(context.db, user.id) : null
      let current = state?.song_id ? await context.db.find(songs, state.song_id) : null
      let recent = [...list].sort((a, b) => b.created_at - a.created_at).slice(0, 8)
      let albums = albumsOf(list)
      let plays = user ? await context.db.findMany(songPlays, { where: { user_id: user.id }, orderBy: ['played_at', 'desc'], limit: 500 }) : []
      let counts = new Map<string, number>()
      for (let play of plays) if (play.played_at > Date.now() - 30 * 86400_000) counts.set(play.song_id, (counts.get(play.song_id) ?? 0) + 1)
      let mostIds = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id]) => id)
      let most = mostIds.length ? (await context.db.findMany(songs, { where: inList(songs.id, mostIds) })).sort((a, b) => mostIds.indexOf(a.id) - mostIds.indexOf(b.id)) : []
      let artists = new Set(list.map((song) => albumArtist(song)?.toLowerCase()).filter(Boolean)).size
      let cards = await visiblePlaylists(context.db, user)
      return context.render(
        <Document title="Music" nav="music" live={['scans']}>
          <div class="page-head">
            <div>
              <h1>Music</h1>
              {list.length > 0 && (
                <p>
                  {count(list.length, 'song', 'songs')} · {count(artists, 'artist', 'artists')} · {count(albums.length, 'album', 'albums')}
                </p>
              )}
            </div>
            {list.length > 0 && <MusicPlay list="all" title="all music" text="Shuffle all music" shuffle class="button primary" />}
          </div>
          <MusicTabs active="home" />
          {list.length === 0 ? (
            <NoMusic />
          ) : (
            <>
              {state && current && (
                <section class="continue-card" aria-label="Continue">
                  <span class="row-thumb">
                    <Cover title={current.album ?? current.title} shape="square" imageUrl={coverHref(current)} />
                  </span>
                  <span class="row-main">
                    <span class="eyebrow" style="color: var(--accent)">
                      Continue · {state.label}
                      {state.shuffle ? ', shuffled' : ''}
                    </span>
                    <strong>{current.title}</strong>
                    <span class="muted">
                      {[current.artist, Number(state.position) > 5 ? `at ${formatLength(Number(state.position))}` : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <MusicContinue songId={current.id} />
                </section>
              )}
              {cards.length > 0 && (
                <section>
                  <div class="section-head">
                    <h2>Playlists</h2>
                    <a href={routes.musicPlaylists.index.href()} class="button quiet">
                      See all
                    </a>
                  </div>
                  <div class="grid">
                    {cards.slice(0, 6).map((card) => (
                      <PlaylistTile key={card.playlist.id} card={card} user={user} />
                    ))}
                  </div>
                </section>
              )}
              <section>
                <div class="section-head">
                  <h2>Something random</h2>
                  <a href={here} class="button quiet">
                    Show others
                  </a>
                </div>
                <div class="grid">
                  {shuffledSample(albums, 6).map((album) => (
                    <AlbumCard key={`${album.artist}|${album.album}`} album={album} />
                  ))}
                </div>
              </section>
              {most.length > 0 && (
                <section>
                  <h2>Your most played lately</h2>
                  <ol class="rows">
                    {most.map((song) => (
                      <SongRow key={song.id} song={song} list={`song:${song.id}`} back={here} hasUser={Boolean(user)} />
                    ))}
                  </ol>
                </section>
              )}
              <section>
                <div class="section-head">
                  <h2>Recently added</h2>
                  <MusicPlay list="recent" title="recently added" text="Play" class="button quiet" />
                </div>
                <ol class="rows">
                  {recent.map((song) => (
                    <SongRow key={song.id} song={song} list="recent" back={here} hasUser={Boolean(user)} />
                  ))}
                </ol>
              </section>
            </>
          )}
        </Document>,
      )
    },

    // Every song, or those matching a search (?q=).
    async songs(context) {
      let query = (context.url.searchParams.get('q') ?? '').trim()
      let all = await loadSongs(context.db)
      let words = searchWords(query)
      let found = query ? all.filter((song) => matchesSearch(song, words)) : all
      let list = query ? `search:${encodeURIComponent(query)}` : 'all'
      // A part at a time (?show= how many), more loading as the list's end comes near: thousands of rows at
      // once made the page slow on a phone. Play, Shuffle and Download still take them all.
      let show = Math.min(Math.max(SONGS_PART, Math.ceil(Number(context.url.searchParams.get('show')) / SONGS_PART) * SONGS_PART || 0), Math.max(found.length, SONGS_PART))
      let songsHref = (shown: number) => {
        let params = new URLSearchParams()
        if (query) params.set('q', query)
        if (shown > SONGS_PART) params.set('show', String(shown))
        let text = params.toString()
        return `${routes.musicPages.songs.href()}${text ? `?${text}` : ''}`
      }
      let here = songsHref(show)
      let albums = query ? albumsOf(found).filter((album) => matchesSearch(album.songs[0], words) || album.album.toLowerCase().includes(query.toLowerCase())) : []
      let artistNames = query
        ? [...new Set(found.map((song) => albumArtist(song)).filter((name): name is string => Boolean(name && name.toLowerCase().includes(query.toLowerCase()))))]
        : []
      return context.render(
        <Document title={query ? `“${query}” in Music` : 'Songs'} nav="music" crumbs={[{ label: 'Music', href: routes.musicPages.index.href() }, { label: query ? 'Search' : 'Songs' }]}>
          <div class="page-head">
            <div>
              <h1>{query ? `“${query}”` : 'Songs'}</h1>
              <p>
                {count(found.length, 'song', 'songs')}
                {found.length > 0 && ` · ${totalLength(found)}`}
              </p>
            </div>
          </div>
          <MusicTabs active={query ? null : 'songs'} />
          {all.length === 0 ? (
            <NoMusic />
          ) : (
            <>
              {artistNames.length > 0 && (
                <p class="chips">
                  {artistNames.slice(0, 12).map((name) => (
                    <a href={artistHref(name)} class="chip">
                      {name}
                    </a>
                  ))}
                </p>
              )}
              {albums.length > 0 && (
                <div class="grid">
                  {albums.slice(0, 6).map((album) => (
                    <AlbumCard key={`${album.artist}|${album.album}`} album={album} />
                  ))}
                </div>
              )}
              {found.length > 0 ? (
                <>
                  <ListActions list={list} title={query ? `“${query}”` : 'all songs'} back={here} hasUser={Boolean(context.user)}>
                    <PhoneDownloadAll
                      itemIds={found.filter(songPlayable).map((song) => song.id)}
                      userId={context.user?.id ?? null}
                      what={query ? 'these songs' : `all music (${formatSize(found.reduce((sum, song) => sum + Number(song.size ?? 0), 0))})`}
                      unit="song"
                    />
                  </ListActions>
                  <ol class="rows">
                    {found.slice(0, show).map((song) => (
                      <SongRow key={song.id} song={song} list={list} back={here} hasUser={Boolean(context.user)} />
                    ))}
                  </ol>
                  {found.length > show && <MoreSongs href={songsHref(show + SONGS_PART)} left={found.length - show} />}
                </>
              ) : (
                <p class="muted">No songs match. Try fewer words.</p>
              )}
            </>
          )}
        </Document>,
      )
    },

    async albums(context) {
      let albums = albumsOf(await loadSongs(context.db))
      return context.render(
        <Document title="Albums" nav="music" crumbs={[{ label: 'Music', href: routes.musicPages.index.href() }, { label: 'Albums' }]}>
          <div class="page-head">
            <div>
              <h1>Albums</h1>
              <p>{count(albums.length, 'album', 'albums')}</p>
            </div>
          </div>
          <MusicTabs active="albums" />
          {albums.length === 0 ? (
            <p class="muted">No albums yet. Songs whose tags name an album show up here.</p>
          ) : (
            <div class="grid">
              {albums.map((album) => (
                <AlbumCard key={`${album.artist}|${album.album}`} album={album} />
              ))}
            </div>
          )}
        </Document>,
      )
    },

    async artists(context) {
      let list = await loadSongs(context.db)
      let byName = new Map<string, { name: string; songs: number; cover: Song | null }>()
      for (let song of list) {
        let name = albumArtist(song)
        if (!name) continue
        let key = name.toLowerCase()
        let entry = byName.get(key) ?? { name, songs: 0, cover: null }
        entry.songs++
        if (!entry.cover && song.cover) entry.cover = song
        byName.set(key, entry)
      }
      let artists = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      let unknown = list.filter((song) => !albumArtist(song)).length
      return context.render(
        <Document title="Artists" nav="music" crumbs={[{ label: 'Music', href: routes.musicPages.index.href() }, { label: 'Artists' }]}>
          <div class="page-head">
            <div>
              <h1>Artists</h1>
              <p>
                {count(artists.length, 'artist', 'artists')}
                {unknown > 0 && ` · ${count(unknown, 'song', 'songs')} without an artist`}
              </p>
            </div>
          </div>
          <MusicTabs active="artists" />
          <div class="grid">
            {artists.map((artist) => (
              <Card key={artist.name} href={artistHref(artist.name)} title={artist.name} sub={count(artist.songs, 'song', 'songs')}>
                <Cover title={artist.name} shape="square" imageUrl={artist.cover ? coverHref(artist.cover) : null} />
              </Card>
            ))}
          </div>
        </Document>,
      )
    },

    async album(context) {
      let artist = context.url.searchParams.get('artist') ?? ''
      let name = context.url.searchParams.get('album') ?? ''
      let list = albumList(artist || null, name)
      let resolved = await resolveList(context.db, list)
      let all = resolved ? resolved.songs : []
      // Songs still being converted belong on the page too, greyed out.
      let shown = (await loadSongs(context.db)).filter((song) => (song.album ?? '').toLowerCase() === name.toLowerCase() && (albumArtist(song) ?? '').toLowerCase() === artist.toLowerCase())
      if (shown.length === 0) return new Response('Album not found', { status: 404 })
      let here = albumHref(artist || null, name)
      let cover = shown.find((song) => song.cover)
      let year = shown.find((song) => song.year)?.year
      let discs = new Set(shown.map((song) => song.disc ?? 1)).size
      return context.render(
        <Document title={name} nav="music" crumbs={[{ label: 'Music', href: routes.musicPages.index.href() }, { label: 'Albums', href: routes.musicPages.albums.href() }, { label: name }]}>
          <div class="hero">
            <Cover title={name} shape="square" imageUrl={cover ? coverHref(cover) : null} large />
            <div class="hero-text">
              <span class="eyebrow">Album</span>
              <h1>{name}</h1>
              <p class="muted">
                {artist && <a href={artistHref(artist)}>{artist}</a>}
                {[year ? String(year) : null, count(shown.length, 'song', 'songs'), totalLength(shown)].filter(Boolean).map((part) => ` · ${part}`)}
              </p>
              {all.length > 0 && (
                <ListActions list={list} title={name} back={here} hasUser={Boolean(context.user)}>
                  <PhoneDownloadAll itemIds={all.map((song) => song.id)} userId={context.user?.id ?? null} what="album" unit="song" />
                  <a href={`${routes.musicEdit.album.index.href()}?${new URLSearchParams({ artist, album: name })}`} class="button big">
                    Edit album
                  </a>
                </ListActions>
              )}
            </div>
          </div>
          <ol class="rows">
            {shown.map((song, i) => (
              <SongRow
                key={song.id}
                song={song}
                list={list}
                back={here}
                hasUser={Boolean(context.user)}
                number={song.track ? (discs > 1 ? Number(`${song.disc ?? 1}${String(song.track).padStart(2, '0')}`) : song.track) : i + 1}
                hideAlbum
              />
            ))}
          </ol>
        </Document>,
      )
    },

    async artist(context) {
      let name = context.url.searchParams.get('name') ?? ''
      let all = await loadSongs(context.db)
      let own = all.filter((song) => byArtist(song, name))
      let remixed = all.filter((song) => remixedByOthers(song, name)).sort(compareSongs)
      if (own.length === 0 && remixed.length === 0) return new Response('Artist not found', { status: 404 })
      let list = artistList(name)
      let here = artistHref(name)
      let albums = albumsOf(own).filter((album) => (album.artist ?? '').toLowerCase() === name.toLowerCase())
      let cover = own.find((song) => song.cover)
      let hasUser = Boolean(context.user)
      return context.render(
        <Document title={name} nav="music" crumbs={[{ label: 'Music', href: routes.musicPages.index.href() }, { label: 'Artists', href: routes.musicPages.artists.href() }, { label: name }]}>
          <div class="hero">
            <Cover title={name} shape="square" imageUrl={cover ? coverHref(cover) : null} large />
            <div class="hero-text">
              <span class="eyebrow">Artist</span>
              <h1>{name}</h1>
              <p class="muted">
                {[count(own.length, 'song', 'songs'), albums.length ? count(albums.length, 'album', 'albums') : null, remixed.length ? `${count(remixed.length, 'more song', 'more songs')} remixed by others` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {own.some(songPlayable) && (
                <ListActions list={list} title={name} back={here} hasUser={hasUser}>
                  <PhoneDownloadAll itemIds={own.filter(songPlayable).map((song) => song.id)} userId={context.user?.id ?? null} what={`${name}'s songs`} unit="song" />
                </ListActions>
              )}
            </div>
          </div>
          {albums.length > 0 && (
            <section>
              <h2>Albums</h2>
              <div class="grid">
                {albums.map((album) => (
                  <AlbumCard key={album.album} album={album} />
                ))}
              </div>
            </section>
          )}
          {own.length > 0 && (
            <section>
              <h2>Songs</h2>
              <ol class="rows">
                {own.map((song) => (
                  <SongRow key={song.id} song={song} list={list} back={here} hasUser={hasUser} />
                ))}
              </ol>
            </section>
          )}
          {remixed.length > 0 && (
            <section>
              <h2>Remixed by others</h2>
              <p class="muted">{name} songs that live under the remixer.</p>
              <ol class="rows">
                {remixed.map((song) => (
                  <SongRow key={song.id} song={song} list={`song:${song.id}`} back={here} hasUser={hasUser} />
                ))}
              </ol>
            </section>
          )}
        </Document>,
      )
    },

    // Served by the server (controller.tsx) and, away from home, by the app from its downloads.
    async audio() {
      return new Response('Not here', { status: 404 })
    },
    async cover() {
      return new Response('Not here', { status: 404 })
    },

    // --- The player (JSON) ---

    async play(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let list = String(context.formData.get('list') ?? '')
      let session = await playList(context.db, context.user, list, {
        songId: String(context.formData.get('song') ?? '') || null,
        shuffle: context.formData.get('shuffle') === 'yes',
      })
      return session ? json(session) : new Response(null, { status: 204 })
    },

    async next(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let session = await nextSong(context.db, context.user, { ended: context.formData.get('ended') === 'yes' })
      return session ? json(session) : new Response(null, { status: 204 })
    },

    async previous(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let session = await previousSong(context.db, context.user)
      return session ? json(session) : new Response(null, { status: 204 })
    },

    async jump(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let session = await jumpTo(context.db, context.user, Number(context.formData.get('at')))
      return session ? json(session) : new Response(null, { status: 204 })
    },

    async mode(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let shuffle = context.formData.get('shuffle')
      let repeat = String(context.formData.get('repeat') ?? '')
      let state = await setMode(context.db, context.user, {
        shuffle: shuffle === 'yes' ? true : shuffle === 'no' ? false : undefined,
        repeat: musicRepeats.includes(repeat as MusicRepeat) ? (repeat as MusicRepeat) : undefined,
      })
      return json({ shuffle: Boolean(state?.shuffle), repeat: state?.repeat ?? 'off' })
    },

    async position(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let position = Number(context.formData.get('position'))
      if (!Number.isFinite(position) || position < 0) return new Response('Bad position', { status: 400 })
      await saveSongPosition(context.db, context.user.id, context.params.songId, position, context.formData.get('ended') === 'yes')
      return new Response(null, { status: 204 })
    },

    async continue(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let session = await continueMusic(context.db, context.user)
      return session ? json(session) : new Response(null, { status: 204 })
    },

    async mix(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let session = await mixSession(context.db, context.user)
      return session ? json(session) : new Response(null, { status: 204 })
    },

    // --- The queue ---

    async queue(context) {
      if (!context.user) return json({ now: null, queue: [], then: [], more: 0 })
      // ?count= how many upcoming songs to show (Show more asks for 25 more each time).
      let count = Math.min(1000, Math.max(5, Number(context.url.searchParams.get('count')) || 25))
      return json(await loadMusicQueue(context.db, context.user.id, count))
    },

    // A song or a whole list, to play next or at the end of the queue. A form: back to the page after.
    async queueAdd(context) {
      let back = String(context.formData.get('return_to') ?? '')
      let done = () => (back.startsWith('/') && !back.startsWith('//') ? redirect(back, 303) : new Response(null, { status: 204 }))
      if (!context.user) return done()
      let mode: 'next' | 'end' = context.formData.get('mode') === 'next' ? 'next' : 'end'
      let songId = String(context.formData.get('song') ?? '')
      let list = String(context.formData.get('list') ?? '')
      let ids: string[] = []
      if (songId) {
        let song = await context.db.find(songs, songId)
        if (song && songPlayable(song)) ids = [song.id]
      } else if (list) {
        ids = ((await resolveList(context.db, list))?.songs ?? []).map((song) => song.id)
      }
      if (ids.length) await addToQueue(context.db, context.user.id, ids, mode)
      return done()
    },

    async queueRemove(context) {
      if (context.user) await removeFromMusicQueue(context.db, context.user.id, context.params.queueId)
      return new Response(null, { status: 204 })
    },

    async queueClear(context) {
      if (context.user) await clearMusicQueue(context.db, context.user.id)
      return new Response(null, { status: 204 })
    },

    async queuePlay(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let session = await playQueued(context.db, context.user, context.params.queueId)
      return session ? json(session) : new Response(null, { status: 204 })
    },
  },
})
