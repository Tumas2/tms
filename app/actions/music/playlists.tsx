import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { loadMusicQueue, resolveList } from '../../data/music-player.ts'
import { songPlayable } from '../../data/music.ts'
import {
  addToPlaylist,
  canChangeSongs,
  canManage,
  canSee,
  createPlaylist,
  deletePlaylist,
  lastUsedPlaylist,
  loadPlaylist,
  moveInPlaylist,
  mosaic,
  playlistHref,
  removeFromPlaylist,
  updatePlaylist,
  visiblePlaylists,
} from '../../data/playlists.ts'
import type { PlaylistCard } from '../../data/playlists.ts'
import { playlists, songs, users } from '../../data/tables.ts'
import type { User } from '../../data/tables.ts'
import { routes } from '../../routes.ts'
import { MoreMenu } from '../../ui/cards.tsx'
import { DragList } from '../../ui/public/drag-list.tsx'
import { tileColour } from '../../ui/public/icons.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { PhoneDownloadAll } from '../../ui/public/downloads.tsx'
import { Document } from '../document.tsx'
import { count, ListActions, MusicTabs, SongRow, totalLength } from './pages.tsx'

// Playlists: your own ("just me") or shared with everyone on this TMS. Everyone may
// add, take out and move songs in a shared one; renaming, sharing and deleting are its owner's.

const crumbs = [{ label: 'Music', href: routes.musicPages.index.href() }, { label: 'Playlists', href: routes.musicPlaylists.index.href() }]

// Only paths inside TMS are followed back to.
function back(value: FormDataEntryValue | string | null, fallback: string): string {
  let text = String(value ?? '')
  return text.startsWith('/') && !text.startsWith('//') ? text : fallback
}

// Up to four covers in a square; a coloured tile with the name when there are none yet.
export function Mosaic(handle: Handle<{ name: string; covers: string[]; large?: boolean }>) {
  return () => {
    let { name, covers } = handle.props
    if (covers.length === 0) {
      return (
        <span class="cover cover-square" style={`background: ${tileColour(name)}`}>
          <span class="cover-title">{name}</span>
        </span>
      )
    }
    let shown = covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1)
    return (
      <span class={shown.length === 4 ? 'cover cover-square mosaic' : 'cover cover-square'}>
        {shown.map((src) => (
          <img src={src} alt="" loading="lazy" />
        ))}
      </span>
    )
  }
}

export function PlaylistTile(handle: Handle<{ card: PlaylistCard; user: User | null }>) {
  return () => {
    let { card, user } = handle.props
    let who = card.playlist.owner_id === user?.id ? (card.playlist.shared ? 'Shared' : 'Just you') : `Shared by ${card.owner ?? 'someone'}`
    return (
      <a href={playlistHref(card.playlist.id)} class="card">
        <Mosaic name={card.playlist.name} covers={card.covers} />
        <span class="card-title">{card.playlist.name}</span>
        <span class="card-sub">
          {who} · {count(card.count, 'song', 'songs')}
        </span>
      </a>
    )
  }
}

// Name, and who sees it; used on the Playlists page and when adding to a new one.
function NewPlaylistForm(handle: Handle<{ song?: string; list?: string; returnTo?: string; submit: string }>) {
  return () => {
    let { song, list, returnTo, submit } = handle.props
    return (
      <form method="post" data-offline="yes" action={routes.musicPlaylists.create.href()} class="new-playlist">
        {song && <input type="hidden" name="song" value={song} />}
        {list && <input type="hidden" name="list" value={list} />}
        {returnTo && <input type="hidden" name="return_to" value={returnTo} />}
        <label>
          Name
          <input name="name" required maxLength={200} placeholder="e.g. Gym, Late night drive" />
        </label>
        <fieldset>
          <legend>Who sees it</legend>
          <label class="choice">
            <input type="radio" name="shared" value="no" checked /> <span>Just me</span>
          </label>
          <label class="choice">
            <input type="radio" name="shared" value="yes" /> <span>Shared: everyone on TMS sees it and can add songs</span>
          </label>
        </fieldset>
        <SubmitButton label={submit} pending="Making it…" class="primary" />
      </form>
    )
  }
}

export default createController(routes.musicPlaylists, {
  actions: {
    async index(context) {
      let user = context.user
      let cards = await visiblePlaylists(context.db, user)
      let mine = cards.filter((card) => card.playlist.owner_id === user?.id)
      let others = cards.filter((card) => card.playlist.owner_id !== user?.id)
      return context.render(
        <Document title="Playlists" nav="music" crumbs={[crumbs[0], { label: 'Playlists' }]}>
          <div class="page-head">
            <div>
              <h1>Playlists</h1>
              <p>{count(cards.length, 'playlist', 'playlists')}</p>
            </div>
          </div>
          <MusicTabs active="playlists" />
          {mine.length > 0 && (
            <section>
              <h2>Yours</h2>
              <div class="grid">
                {mine.map((card) => (
                  <PlaylistTile key={card.playlist.id} card={card} user={user} />
                ))}
              </div>
            </section>
          )}
          {others.length > 0 && (
            <section>
              <h2>Shared by others</h2>
              <div class="grid">
                {others.map((card) => (
                  <PlaylistTile key={card.playlist.id} card={card} user={user} />
                ))}
              </div>
            </section>
          )}
          {user ? (
            <details class="panel" open={cards.length === 0}>
              <summary>New playlist</summary>
              <NewPlaylistForm submit="Make playlist" />
            </details>
          ) : (
            <p class="muted">
              <a href={routes.users.index.href()}>Pick a user</a> to make playlists.
            </p>
          )}
        </Document>,
      )
    },

    async show(context) {
      let data = await loadPlaylist(context.db, context.params.playlistId)
      let user = context.user
      if (!data || !canSee(data.playlist, user)) return new Response('Playlist not found', { status: 404 })
      let { playlist, entries } = data
      let here = playlistHref(playlist.id)
      let list = `playlist:${playlist.id}`
      let ownerName = playlist.owner_id === user?.id ? null : ((await context.db.find(users, playlist.owner_id))?.name ?? 'someone')
      let changeable = canChangeSongs(playlist, user)
      let songsIn = entries.map((entry) => entry.song)
      let move = (entryId: string, to: number, label: string) => (
        <form method="post" data-offline="yes" action={routes.musicPlaylists.move.href({ playlistId: playlist.id, entryId })} data-rmx-reset-scroll="false">
          <input type="hidden" name="to" value={String(to)} />
          <button type="submit">{label}</button>
        </form>
      )
      return context.render(
        <Document title={playlist.name} nav="music" crumbs={[...crumbs, { label: playlist.name }]}>
          <div class="hero">
            <Mosaic name={playlist.name} covers={mosaic(songsIn)} large />
            <div class="hero-text">
              <span class="eyebrow">{playlist.shared ? (ownerName ? `Shared playlist · made by ${ownerName}` : 'Shared playlist · everyone sees it') : 'Playlist · just you'}</span>
              <h1>{playlist.name}</h1>
              <p class="muted">
                {count(entries.length, 'song', 'songs')}
                {entries.length > 0 && ` · ${totalLength(songsIn)}`}
              </p>
              {songsIn.some(songPlayable) && (
                <ListActions list={list} title={playlist.name} back={here} hasUser={Boolean(user)}>
                  <PhoneDownloadAll itemIds={songsIn.filter(songPlayable).map((song) => song.id)} userId={user?.id ?? null} what="playlist" unit="song" keep keepList={list} />
                  {canManage(playlist, user) && (
                    <MoreMenu label={`More for ${playlist.name}`}>
                      <form method="post" data-offline="yes" action={routes.musicPlaylists.update.href({ playlistId: playlist.id })}>
                        <input type="hidden" name="shared" value={playlist.shared ? 'no' : 'yes'} />
                        <button type="submit">{playlist.shared ? 'Make it just mine' : 'Share with everyone'}</button>
                      </form>
                      <a href={`${here}?rename=1`}>Rename…</a>
                      <a href={routes.musicPlaylists.delete.index.href({ playlistId: playlist.id })}>Delete playlist…</a>
                    </MoreMenu>
                  )}
                </ListActions>
              )}
              {canManage(playlist, user) && (context.url.searchParams.has('rename') || entries.length === 0) && (
                <form method="post" data-offline="yes" action={routes.musicPlaylists.update.href({ playlistId: playlist.id })} class="inline-form">
                  <label class="visually-hidden" for="playlist-name">
                    Name
                  </label>
                  <input id="playlist-name" name="name" defaultValue={playlist.name} required maxLength={200} />
                  <button type="submit">Rename</button>
                  {entries.length === 0 && <a href={routes.musicPlaylists.delete.index.href({ playlistId: playlist.id })}>Delete playlist…</a>}
                </form>
              )}
            </div>
          </div>
          {entries.length === 0 ? (
            <p class="muted">No songs yet. Use "Add to playlist…" in a song's ⋯ menu, or Add to playlist on an album or artist.</p>
          ) : (
            <ol class="rows">
              {entries.map((entry, i) => (
                <SongRow
                  key={entry.id}
                  song={entry.song}
                  list={list}
                  back={here}
                  hasUser={Boolean(user)}
                  number={i + 1}
                  withCover
                  dragId={changeable && entries.length > 1 ? entry.id : undefined}
                  menu={
                    changeable && (
                      <>
                        {i > 0 && move(entry.id, 0, 'Move to the top')}
                        {i > 0 && move(entry.id, i - 1, 'Move up')}
                        {i < entries.length - 1 && move(entry.id, i + 1, 'Move down')}
                        {i < entries.length - 1 && move(entry.id, entries.length - 1, 'Move to the bottom')}
                        <form method="post" data-offline="yes" action={routes.musicPlaylists.remove.href({ playlistId: playlist.id, entryId: entry.id })} data-rmx-reset-scroll="false">
                          <button type="submit">Take out of {playlist.name}</button>
                        </form>
                      </>
                    )
                  }
                />
              ))}
            </ol>
          )}
          {changeable && entries.length > 1 && <DragList moveUrl={routes.musicPlaylists.move.href({ playlistId: playlist.id, entryId: '{id}' })} />}
        </Document>,
      )
    },

    // "Add to playlist": pick one (the last one used first), or make a new one.
    async pick(context) {
      let user = context.user
      let songId = context.url.searchParams.get('song') ?? ''
      let list = context.url.searchParams.get('list') ?? ''
      let returnTo = back(context.url.searchParams.get('return_to'), routes.musicPages.index.href())
      if (!user) return redirect(routes.users.index.href(), 303)
      let what = songId ? ((await context.db.find(songs, songId))?.title ?? null) : list ? ((await resolveList(context.db, list))?.label ?? null) : null
      if (!what) return new Response('Nothing to add', { status: 404 })
      let cards = (await visiblePlaylists(context.db, user)).filter((card) => canChangeSongs(card.playlist, user))
      let last = await lastUsedPlaylist(context.db, user)
      cards.sort((a, b) => Number(b.playlist.id === last) - Number(a.playlist.id === last))
      let button = (card: PlaylistCard) => (
        <form method="post" data-offline="yes" action={routes.musicPlaylists.add.href({ playlistId: card.playlist.id })} class="pick-playlist">
          {songId && <input type="hidden" name="song" value={songId} />}
          {list && <input type="hidden" name="list" value={list} />}
          <input type="hidden" name="return_to" value={returnTo} />
          <button type="submit">
            <span class="pick-cover">
              <Mosaic name={card.playlist.name} covers={card.covers} />
            </span>
            <span class="row-main">
              <strong>{card.playlist.name}</strong>
              <span class="muted">
                {card.playlist.id === last ? 'Last used · ' : ''}
                {card.playlist.owner_id === user.id ? (card.playlist.shared ? 'Shared' : 'Just you') : `Shared by ${card.owner ?? 'someone'}`} ·{' '}
                {count(card.count, 'song', 'songs')}
              </span>
            </span>
          </button>
        </form>
      )
      return context.render(
        <Document title="Add to playlist" nav="music" crumbs={[...crumbs, { label: 'Add to playlist' }]}>
          <h1>Add “{what}” to…</h1>
          {cards.length > 0 && <div class="pick-list">{cards.map(button)}</div>}
          <details class="panel" open={cards.length === 0}>
            <summary>New playlist</summary>
            <NewPlaylistForm song={songId || undefined} list={list || undefined} returnTo={returnTo} submit="Make it and add" />
          </details>
          <p>
            <a href={returnTo}>Cancel</a>
          </p>
        </Document>,
      )
    },

    async create(context) {
      let user = context.user
      if (!user) return redirect(routes.users.index.href(), 303)
      let name = String(context.formData.get('name') ?? '').trim()
      if (!name) return redirect(routes.musicPlaylists.index.href(), 303)
      let playlist = await createPlaylist(context.db, user, name, context.formData.get('shared') === 'yes')
      let ids = await songIdsFrom(context.db, context.formData)
      if (ids.length) await addToPlaylist(context.db, playlist.id, ids, user)
      let returnTo = context.formData.get('return_to')
      return redirect(returnTo ? back(returnTo, playlistHref(playlist.id)) : playlistHref(playlist.id), 303)
    },

    async add(context) {
      let user = context.user
      let playlist = await context.db.find(playlists, context.params.playlistId)
      if (!playlist || !canChangeSongs(playlist, user)) return new Response('Playlist not found', { status: 404 })
      let ids = await songIdsFrom(context.db, context.formData)
      if (ids.length) await addToPlaylist(context.db, playlist.id, ids, user!)
      return redirect(back(context.formData.get('return_to'), playlistHref(playlist.id)), 303)
    },

    async update(context) {
      let playlist = await context.db.find(playlists, context.params.playlistId)
      if (!playlist || !canManage(playlist, context.user)) return new Response('Playlist not found', { status: 404 })
      let shared = context.formData.get('shared')
      let name = context.formData.get('name')
      await updatePlaylist(context.db, playlist.id, {
        name: name === null ? undefined : String(name),
        shared: shared === 'yes' ? true : shared === 'no' ? false : undefined,
      })
      return redirect(playlistHref(playlist.id), 303)
    },

    async remove(context) {
      let playlist = await context.db.find(playlists, context.params.playlistId)
      if (!playlist || !canChangeSongs(playlist, context.user)) return new Response('Playlist not found', { status: 404 })
      await removeFromPlaylist(context.db, context.params.entryId)
      return redirect(playlistHref(playlist.id), 303)
    },

    async move(context) {
      let playlist = await context.db.find(playlists, context.params.playlistId)
      if (!playlist || !canChangeSongs(playlist, context.user)) return new Response('Playlist not found', { status: 404 })
      await moveInPlaylist(context.db, context.params.entryId, Number(context.formData.get('to')))
      return redirect(playlistHref(playlist.id), 303)
    },

    // The queue as a new playlist (from the Queues panel): the song playing, then the queue. JSON: its page.
    async queueSave(context) {
      let user = context.user
      if (!user) return new Response('No user picked', { status: 400 })
      let view = await loadMusicQueue(context.db, user.id, 0)
      let ids = [...(view.now ? [view.now.songId] : []), ...view.queue.map((song) => song.songId)]
      if (ids.length === 0) return new Response('Nothing to save', { status: 400 })
      let name = String(context.formData.get('name') ?? '').trim() || `Queue, ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
      let playlist = await createPlaylist(context.db, user, name, false)
      await addToPlaylist(context.db, playlist.id, ids, user)
      return Response.json({ href: playlistHref(playlist.id) })
    },
  },
})

// The songs a form asks to add: one song, or a whole list (an album, an artist…), playable ones only.
async function songIdsFrom(db: Parameters<typeof resolveList>[0], formData: FormData): Promise<string[]> {
  let songId = String(formData.get('song') ?? '')
  let list = String(formData.get('list') ?? '')
  if (songId) {
    let song = await db.find(songs, songId)
    return song ? [song.id] : []
  }
  if (list) return ((await resolveList(db, list))?.songs ?? []).map((song) => song.id)
  return []
}

// Deleting a playlist: asks first. Only its owner can; the songs themselves stay.
export const playlistDeleteController = createController(routes.musicPlaylists.delete, {
  actions: {
    async index(context) {
      let data = await loadPlaylist(context.db, context.params.playlistId)
      if (!data || !canManage(data.playlist, context.user)) return new Response('Playlist not found', { status: 404 })
      return context.render(
        <Document title={`Delete ${data.playlist.name}`} nav="music" crumbs={[...crumbs, { label: data.playlist.name, href: playlistHref(data.playlist.id) }, { label: 'Delete' }]}>
          <h1>Delete “{data.playlist.name}”?</h1>
          <p>
            The playlist and its order go ({count(data.entries.length, 'song', 'songs')}
            {data.playlist.shared ? ', and everyone else loses it too' : ''}). The songs themselves stay in Music.
          </p>
          <form method="post" data-offline="yes" class="actions">
            <SubmitButton label="Delete playlist" pending="Deleting…" class="primary" />
            <a href={playlistHref(data.playlist.id)} class="button">
              Cancel
            </a>
          </form>
        </Document>,
      )
    },
    async action(context) {
      let playlist = await context.db.find(playlists, context.params.playlistId)
      if (!playlist || !canManage(playlist, context.user)) return new Response('Playlist not found', { status: 404 })
      await deletePlaylist(context.db, playlist.id)
      return redirect(routes.musicPlaylists.index.href(), 303)
    },
  },
})

