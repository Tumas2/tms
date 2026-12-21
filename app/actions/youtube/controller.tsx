import type { Handle } from 'remix/component'
import { and, eq, inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { loadCovers, loadDurations, loadNotReadyLabels, loadReady, loadWatched, sections } from '../../data/browse.ts'
import type { Watched } from '../../data/browse.ts'
import { collections, itemInCollection, mediaItems } from '../../data/tables.ts'
import type { Collection, CollectionLink, MediaItem, User } from '../../data/tables.ts'
import { linkLabel, listLinks } from '../../data/links.ts'
import { ulid } from '../../data/ulid.ts'
import { listPlaylists, playlistOrder, savePlaylistOrder } from '../../data/youtube.ts'
import { routes } from '../../routes.ts'
import { formKey, watchedLabel } from '../../ui/format.ts'
import { Avatar, Card, Cover, CoverBadge, CoverProgress, DragHandle, formatDuration, ListControls, MoreMenu, pick, timeLeft, WatchedTick } from '../../ui/cards.tsx'
import type { Choice } from '../../ui/cards.tsx'
import { PhoneBadge, PhoneMark } from '../../ui/public/downloads.tsx'
import { DragList } from '../../ui/public/drag-list.tsx'
import { PlayIcon } from '../../ui/public/icons.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { LiveProgress } from '../../ui/public/live.tsx'
import { Document } from '../document.tsx'

interface VideoRow {
  item: MediaItem
  ready: boolean
  status: string
  watched: Watched | undefined
  duration: number | undefined
  cover: string | undefined
}

export async function videoRows(db: Database, user: User | null, ids: string[]): Promise<VideoRow[]> {
  if (ids.length === 0) return []
  let [items, ready, watched, labels, durations, covers] = await Promise.all([
    db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }),
    loadReady(db, ids),
    loadWatched(db, user, ids),
    loadNotReadyLabels(db, ids),
    loadDurations(db, ids),
    loadCovers(db, 'item', ids),
  ])
  // Only imported videos; new ones wait in Manage > New files.
  return ids.flatMap((id) => {
    let item = items.find((i) => i.id === id && i.reviewed)
    return item
      ? [
          {
            item,
            ready: ready.has(id),
            status: labels.get(id) ?? 'not ready',
            watched: watched.get(id),
            duration: durations.get(id),
            cover: covers.get(id),
          },
        ]
      : []
  })
}

function started(row: VideoRow): boolean {
  return !!row.watched && !row.watched.finished && row.watched.position > 5
}

// "12 min" / "9 min left" / "Watched".
function videoLine(row: VideoRow): string {
  if (row.watched?.finished) return 'Watched'
  if (started(row)) return row.duration ? timeLeft(row.watched!.position, row.duration) : watchedLabel(row.watched)
  return row.duration ? formatDuration(row.duration) : ''
}

// A 16:9 thumbnail with the video's status on it.
function VideoCover(handle: Handle<{ row: VideoRow; small?: boolean }>) {
  return () => {
    let { row, small } = handle.props
    return (
      <Cover title={row.item.title} shape="wide" imageId={row.cover}>
        {!small && !row.ready && (
          <CoverBadge>
            <LiveProgress itemId={row.item.id} label={row.status} />
          </CoverBadge>
        )}
        {!small && row.watched?.finished && <WatchedTick />}
        {started(row) && row.duration ? <CoverProgress fraction={row.watched!.position / row.duration} /> : null}
        {!small && <PhoneMark itemId={row.item.id} />}
      </Cover>
    )
  }
}

function playHref(row: VideoRow, playlistId?: string) {
  let href = routes.watch.show.href({ itemId: row.item.id })
  return playlistId ? `${href}?playlist=${playlistId}` : href
}

export async function loadCollection(db: Database, id: string, type: 'channel' | 'playlist') {
  let found = await db.find(collections, id)
  return found && found.type === type && (type === 'channel' || found.parent_id) ? found : null
}

interface PlaylistSummary {
  playlist: Collection
  count: number
  watched: number
  first: string | null
  cover: VideoRow | null
}

// --- Channel page: its playlists, then all its videos ---

// All videos: which to show and in what order (like the section pages; the first is the default).
const videoFilters: Choice[] = [
  { value: 'all', label: 'All' },
  { value: 'unwatched', label: 'Not watched' },
  { value: 'progress', label: 'In progress' },
]
const videoSorts: Choice[] = [
  { value: 'title', label: 'Title' },
  { value: 'added', label: 'Recently added' },
  { value: 'longest', label: 'Longest' },
]

interface VideoList {
  filter: string
  sort: string
  // Filters only with a user picked (they're about what that user watched).
  hasUser: boolean
}

function filterAndSort(videos: VideoRow[], { filter, sort }: VideoList): VideoRow[] {
  let rows = [...videos]
  if (filter === 'unwatched') rows = rows.filter((row) => !row.watched?.finished && !started(row))
  if (filter === 'progress') rows = rows.filter(started)
  if (sort === 'added') rows.sort((a, b) => b.item.created_at - a.item.created_at)
  // Videos without a known length go last.
  if (sort === 'longest') rows.sort((a, b) => (b.duration ?? -1) - (a.duration ?? -1))
  return rows
}

function ChannelPage(
  handle: Handle<{
    channel: Collection
    picture?: string
    links: CollectionLink[]
    playlists: PlaylistSummary[]
    videos: VideoRow[]
    list: VideoList
    error?: string
  }>,
) {
  return () => {
    let { channel, picture, links, playlists, videos, list, error } = handle.props
    let shown = filterAndSort(videos, list)
    let total = videos.reduce((sum, row) => sum + (row.duration ?? 0), 0)
    let facts = [
      `${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`,
      `${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'}`,
      total > 0 && formatDuration(total),
    ].filter(Boolean)
    return (
      <Document title={channel.title} nav="youtube" crumbs={[sections.youtube, { label: channel.title }]} live={['queue']}>
        <section class="hero">
          <Avatar title={channel.title} imageId={picture} big />
          <div class="hero-text">
            <span class="eyebrow">Channel</span>
            <h1>{channel.title}</h1>
            <p class="muted">{facts.join(' · ')}</p>
            {channel.description && <p class="description">{channel.description}</p>}
            <div class="links">
              {links.map((link) => (
                <a key={link.id} href={link.url} class="button quiet" target="_blank" rel="noopener noreferrer" title={link.url}>
                  {linkLabel(link)} ↗
                </a>
              ))}
              <a href={routes.youtubePages.edit.index.href({ channelId: channel.id })} class="button quiet">
                Edit channel
              </a>
              <MoreMenu label="More: remove the channel">
                <a href={routes.youtubePages.removeChannel.index.href({ channelId: channel.id })}>Remove channel…</a>
              </MoreMenu>
            </div>
            <form method="post" action={routes.youtubePages.createPlaylist.href({ channelId: channel.id })} class="inline-form">
              <label class="visually-hidden" for="new-playlist">
                New playlist
              </label>
              <input id="new-playlist" name="title" size={24} placeholder="New playlist name" />
              <button type="submit" class="quiet">
                New playlist
              </button>
            </form>
            {error && <p class="error">{error}</p>}
          </div>
        </section>

        <h2>Playlists</h2>
        {playlists.length === 0 ? (
          <p class="muted">No playlists yet.</p>
        ) : (
          <div class="grid grid-wide">
            {playlists.map(({ playlist, count, watched, first, cover }) => (
              <div key={playlist.id} class="card">
                <a href={routes.youtubePages.playlist.href({ playlistId: playlist.id })} class="card">
                  {cover?.cover ? <VideoCover row={cover} small /> : <Cover title={playlist.title} shape="wide" />}
                  <span class="card-title">{playlist.title}</span>
                  <span class="card-sub">
                    {count} {count === 1 ? 'video' : 'videos'}
                    {watched > 0 && ` · ${watched} watched · ${count - watched} to go`}
                  </span>
                </a>
                {first && (
                  <a href={`${routes.watch.show.href({ itemId: first })}?playlist=${playlist.id}`} class="button quiet" style="align-self: flex-start">
                    <PlayIcon playing={false} size={13} />
                    Play all
                  </a>
                )}
              </div>
            ))}
          </div>
        )}

        <div class="page-head">
          <h2 style="margin: 0">All videos</h2>
          {videos.length > 1 && (
            <ListControls
              path={routes.youtubePages.channel.href({ channelId: channel.id })}
              filters={list.hasUser ? videoFilters : undefined}
              filter={list.filter}
              sorts={videoSorts}
              sort={list.sort}
            />
          )}
        </div>
        {shown.length === 0 && videos.length > 0 && <p class="muted">Nothing here with this filter.</p>}
        <div class="grid grid-wide">
          {shown.map((row) => (
            <Card key={row.item.id} href={routes.items.show.href({ itemId: row.item.id })} title={row.item.title} sub={videoLine(row)} dim={row.watched?.finished}>
              <VideoCover row={row} />
            </Card>
          ))}
        </div>
      </Document>
    )
  }
}

// --- Playlist page: videos in order, reorder, add from the channel ---

function PlaylistPage(handle: Handle<{ channel: Collection; playlist: Collection; videos: VideoRow[]; others: MediaItem[]; error?: string }>) {
  return () => {
    let { channel, playlist, videos, others, error } = handle.props
    let button = (href: string, label: string) => (
      <form method="post" data-rmx-reset-scroll="false" action={href} class="inline-form">
        <button type="submit" class="quiet">
          {label}
        </button>
      </form>
    )
    let first = videos.find((row) => row.ready)
    // Where the user is in the playlist: the first ready video after the last one they watched
    // or started. Nothing to continue when they haven't begun, or have watched everything.
    let lastTouched = videos.findLastIndex((row) => row.watched && (row.watched.finished || row.watched.position > 5))
    let resume =
      lastTouched === -1
        ? undefined
        : started(videos[lastTouched])
          ? videos[lastTouched]
          : videos.slice(lastTouched + 1).find((row) => row.ready && !row.watched?.finished)
    let watchedCount = videos.filter((row) => row.watched?.finished).length
    let facts = [
      `${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`,
      watchedCount > 0 && `${watchedCount} watched`,
    ].filter(Boolean)
    return (
      <Document
        title={playlist.title}
        nav="youtube"
        crumbs={[sections.youtube, { label: channel.title, href: routes.youtubePages.channel.href({ channelId: channel.id }) }, { label: playlist.title }]}
        live={['queue']}
      >
        <section class="hero hero-wide">
          {videos[0]?.cover ? <VideoCover row={videos[0]} small /> : <Cover title={playlist.title} shape="wide" />}
          <div class="hero-text">
            <span class="eyebrow">Playlist</span>
            <h1>{playlist.title}</h1>
            <p class="muted">
              From <a href={routes.youtubePages.channel.href({ channelId: channel.id })}>{channel.title}</a> · {facts.join(' · ')}
            </p>
            {first && (
              <div class="actions">
                {resume ? (
                  <>
                    <a href={playHref(resume, playlist.id)} class="button primary big">
                      <PlayIcon playing={false} size={16} />
                      Continue · video {videos.indexOf(resume) + 1}
                    </a>
                    <a href={`${routes.watch.show.href({ itemId: first.item.id })}?playlist=${playlist.id}&from=start`} class="button quiet big">
                      Play from the start
                    </a>
                  </>
                ) : (
                  <a href={`${routes.watch.show.href({ itemId: first.item.id })}?playlist=${playlist.id}`} class="button primary big">
                    <PlayIcon playing={false} size={16} />
                    Play all
                  </a>
                )}
                <span class="muted">Each video starts the next one.</span>
              </div>
            )}
            <MoreMenu label="More: rename or remove the playlist">
              <form method="post" action={routes.youtubePages.renamePlaylist.href({ playlistId: playlist.id })} class="menu-form">
                <label>
                  New name
                  <input id="playlist-name" name="title" value={playlist.title} size={18} />
                </label>
                <button type="submit" class="quiet">
                  Rename
                </button>
              </form>
              <a href={routes.youtubePages.removePlaylist.index.href({ playlistId: playlist.id })}>Remove playlist…</a>
            </MoreMenu>
            {error && <p class="error">{error}</p>}
          </div>
        </section>

        {videos.length === 0 && <p>No videos yet. Add some below.</p>}
        <ol class="rows">
          {videos.map((row, i) => (
            <li key={row.item.id} class={row.watched?.finished ? 'row dim' : 'row'} data-id={row.item.id}>
              <DragHandle />
              <span class="row-num">{i + 1}</span>
              <span class="row-thumb cover-wide">
                <VideoCover row={row} small />
              </span>
              <span class="row-main">
                <a href={routes.items.show.href({ itemId: row.item.id })}>{row.item.title}</a>
                <span class="muted">
                  {videoLine(row)}
                  <PhoneBadge itemId={row.item.id} separator={videoLine(row) !== ''} />
                </span>
              </span>
              <span class="row-side">
                {!row.ready && (
                  <span class="badge">
                    <LiveProgress itemId={row.item.id} label={row.status} />
                  </span>
                )}
                {i > 0 && button(`${routes.youtubePages.moveInPlaylist.href({ playlistId: playlist.id, itemId: row.item.id })}?by=-1`, 'Up')}
                {i < videos.length - 1 &&
                  button(`${routes.youtubePages.moveInPlaylist.href({ playlistId: playlist.id, itemId: row.item.id })}?by=1`, 'Down')}
                {button(routes.youtubePages.removeFromPlaylist.href({ playlistId: playlist.id, itemId: row.item.id }), 'Remove from playlist')}
                {row.ready ? (
                  <a href={playHref(row, playlist.id)} class="button play-button" aria-label={`Play ${row.item.title}`}>
                    <PlayIcon playing={false} size={13} />
                  </a>
                ) : (
                  <span class="play-button" />
                )}
              </span>
            </li>
          ))}
        </ol>
        {videos.length > 1 && <DragList saveUrl={routes.youtubePages.reorderPlaylist.href({ playlistId: playlist.id })} />}

        {others.length > 0 && (
          <form
            method="post"
            data-rmx-reset-scroll="false"
            data-rmx-key={formKey(others.map((item) => item.id))}
            action={routes.youtubePages.addToPlaylist.href({ playlistId: playlist.id })}
            class="note"
          >
            <span class="inline-form">
              <label>
                Add a video from {channel.title}{' '}
                <select name="item_id" style="max-width: 420px">
                  {others.map((item) => (
                    <option value={item.id}>{item.title}</option>
                  ))}
                </select>
              </label>
              <button type="submit">Add to the end</button>
            </span>
          </form>
        )}
        <p class="muted">Removing a video from the playlist keeps it in the channel.</p>
      </Document>
    )
  }
}

async function loadPlaylist(db: Database, playlistId: string) {
  let playlist = await loadCollection(db, playlistId, 'playlist')
  let channel = playlist?.parent_id ? await loadCollection(db, playlist.parent_id, 'channel') : null
  return playlist && channel ? { playlist, channel } : null
}

async function renderPlaylist(db: Database, user: User | null, channel: Collection, playlist: Collection, error?: string) {
  let order = await playlistOrder(db, playlist.id)
  let videos = await videoRows(db, user, order)
  let channelIds = await channelVideoIds(db, channel.id)
  let others = channelIds.length
    ? (await db.findMany(mediaItems, { where: inList(mediaItems.id, channelIds), orderBy: ['title', 'asc'] })).filter(
        (item) => item.reviewed && !order.includes(item.id),
      )
    : []
  return <PlaylistPage channel={channel} playlist={playlist} videos={videos} others={others} error={error} />
}

// --- Removing a playlist: asks first; its videos stay in the channel ---

function RemovePlaylistPage(handle: Handle<{ channel: Collection; playlist: Collection; count: number }>) {
  return () => {
    let { channel, playlist, count } = handle.props
    let back = routes.youtubePages.playlist.href({ playlistId: playlist.id })
    return (
      <Document
        title={`Remove ${playlist.title}`}
        nav="youtube"
        crumbs={[
          sections.youtube,
          { label: channel.title, href: routes.youtubePages.channel.href({ channelId: channel.id }) },
          { label: playlist.title, href: back },
          { label: 'Remove' },
        ]}
      >
        <section class="dialog" aria-labelledby="remove-title">
          <h1 id="remove-title">Remove the playlist "{playlist.title}"?</h1>
          <p>
            {count === 0 ? 'It has no videos.' : `Its ${count} ${count === 1 ? 'video stays' : 'videos stay'} in ${channel.title}`}
            {count > 0 && ', with their watch progress. Only the playlist and its order go.'}
          </p>
          <form method="post" action={routes.youtubePages.removePlaylist.action.href({ playlistId: playlist.id })} class="actions" style="justify-content: flex-end">
            <a href={back} class="button quiet big">
              Keep it
            </a>
            <SubmitButton label="Remove playlist" pending="Removing…" class="primary big" />
          </form>
        </section>
      </Document>
    )
  }
}

export const removePlaylistController = createController(routes.youtubePages.removePlaylist, {
  actions: {
    async index(context) {
      let found = await loadPlaylist(context.db, context.params.playlistId)
      if (!found) return new Response('Playlist not found', { status: 404 })
      let count = (await playlistOrder(context.db, found.playlist.id)).length
      return context.render(<RemovePlaylistPage channel={found.channel} playlist={found.playlist} count={count} />)
    },
    async action(context) {
      let found = await loadPlaylist(context.db, context.params.playlistId)
      if (!found) return new Response('Playlist not found', { status: 404 })
      // Its links (the order) go with it; the videos stay in the channel.
      await context.db.delete(collections, found.playlist.id)
      return redirect(routes.youtubePages.channel.href({ channelId: found.channel.id }), 303)
    },
  },
})

export async function channelVideoIds(db: Database, channelId: string): Promise<string[]> {
  let links = await db.findMany(itemInCollection, { where: { collection_id: channelId } })
  let items = links.length ? await db.findMany(mediaItems, { where: inList(mediaItems.id, links.map((l) => l.item_id)), orderBy: ['title', 'asc'] }) : []
  return items.map((item) => item.id)
}

async function renderChannel(db: Database, user: User | null, channel: Collection, params = new URLSearchParams(), error?: string) {
  let playlists = await Promise.all(
    (await listPlaylists(db, channel.id)).map(async (playlist) => {
      let rows = await videoRows(db, user, await playlistOrder(db, playlist.id))
      return {
        playlist,
        count: rows.length,
        watched: rows.filter((row) => row.watched?.finished).length,
        first: rows.find((row) => row.ready)?.item.id ?? null,
        cover: rows[0] ?? null,
      }
    }),
  )
  let [videos, links, covers] = await Promise.all([
    videoRows(db, user, await channelVideoIds(db, channel.id)),
    listLinks(db, channel.id),
    loadCovers(db, 'collection', [channel.id]),
  ])
  let list = { filter: user ? pick(params, 'show', videoFilters) : 'all', sort: pick(params, 'sort', videoSorts), hasUser: user !== null }
  return <ChannelPage channel={channel} picture={covers.get(channel.id)} links={links} playlists={playlists} videos={videos} list={list} error={error} />
}

export default createController(routes.youtubePages, {
  actions: {
    async channel(context) {
      let channel = await loadCollection(context.db, context.params.channelId, 'channel')
      if (!channel) return new Response('Channel not found', { status: 404 })
      return context.render(await renderChannel(context.db, context.user, channel, context.url.searchParams))
    },

    async createPlaylist(context) {
      let channel = await loadCollection(context.db, context.params.channelId, 'channel')
      if (!channel) return new Response('Channel not found', { status: 404 })
      let title = String(context.formData.get('title') ?? '').trim()
      let existing = await listPlaylists(context.db, channel.id)
      let error = !title ? 'Enter a name for the playlist.' : existing.some((p) => p.title.toLowerCase() === title.toLowerCase()) ? 'That playlist already exists.' : null
      if (error) return context.render(await renderChannel(context.db, context.user, channel, undefined, error), { status: 400 })
      let id = ulid()
      await context.db.create(collections, {
        id,
        type: 'playlist',
        parent_id: channel.id,
        owner_id: null,
        title,
        year: null,
        number: null,
        section: null,
        description: null,
        created_at: Date.now(),
      })
      return redirect(routes.youtubePages.playlist.href({ playlistId: id }), 303)
    },

    async playlist(context) {
      let found = await loadPlaylist(context.db, context.params.playlistId)
      if (!found) return new Response('Playlist not found', { status: 404 })
      return context.render(await renderPlaylist(context.db, context.user, found.channel, found.playlist))
    },

    async renamePlaylist(context) {
      let found = await loadPlaylist(context.db, context.params.playlistId)
      if (!found) return new Response('Playlist not found', { status: 404 })
      let { channel, playlist } = found
      let title = String(context.formData.get('title') ?? '').trim()
      let others = (await listPlaylists(context.db, channel.id)).filter((p) => p.id !== playlist.id)
      let error = !title ? 'Enter a name for the playlist.' : others.some((p) => p.title.toLowerCase() === title.toLowerCase()) ? 'That playlist already exists.' : null
      if (error) return context.render(await renderPlaylist(context.db, context.user, channel, playlist, error), { status: 400 })
      await context.db.update(collections, playlist.id, { title })
      return redirect(routes.youtubePages.playlist.href({ playlistId: playlist.id }), 303)
    },

    async addToPlaylist(context) {
      let playlist = await loadCollection(context.db, context.params.playlistId, 'playlist')
      if (!playlist?.parent_id) return new Response('Playlist not found', { status: 404 })
      let itemId = String(context.formData.get('item_id') ?? '')
      let inChannel = await context.db.findOne(itemInCollection, { where: { item_id: itemId, collection_id: playlist.parent_id } })
      if (inChannel) {
        let order = await playlistOrder(context.db, playlist.id)
        if (!order.includes(itemId)) await savePlaylistOrder(context.db, playlist.id, [...order, itemId])
      }
      return redirect(routes.youtubePages.playlist.href({ playlistId: playlist.id }), 303)
    },

    async moveInPlaylist(context) {
      let playlist = await loadCollection(context.db, context.params.playlistId, 'playlist')
      if (!playlist) return new Response('Playlist not found', { status: 404 })
      let order = await playlistOrder(context.db, playlist.id)
      let from = order.indexOf(context.params.itemId)
      let to = from + (Number(context.url.searchParams.get('by')) || 0)
      if (from !== -1 && to >= 0 && to < order.length) {
        order.splice(from, 1)
        order.splice(to, 0, context.params.itemId)
        await savePlaylistOrder(context.db, playlist.id, order)
      }
      return redirect(routes.youtubePages.playlist.href({ playlistId: playlist.id }), 303)
    },

    // Drag to reorder: only accepted when it holds exactly the playlist's videos.
    async reorderPlaylist(context) {
      let playlist = await loadCollection(context.db, context.params.playlistId, 'playlist')
      if (!playlist) return new Response('Playlist not found', { status: 404 })
      let order = await playlistOrder(context.db, playlist.id)
      let next = context.formData.getAll('ids').map(String)
      // The page only lists imported videos; keep any others at the end, in their old order.
      let rest = order.filter((id) => !next.includes(id))
      if (next.some((id) => !order.includes(id))) return new Response(null, { status: 409 })
      await savePlaylistOrder(context.db, playlist.id, [...next, ...rest])
      return new Response(null, { status: 204 })
    },

    async removeFromPlaylist(context) {
      let playlist = await loadCollection(context.db, context.params.playlistId, 'playlist')
      if (!playlist) return new Response('Playlist not found', { status: 404 })
      await context.db.deleteMany(itemInCollection, {
        where: and(eq(itemInCollection.item_id, context.params.itemId), eq(itemInCollection.collection_id, playlist.id)),
      })
      await savePlaylistOrder(context.db, playlist.id, await playlistOrder(context.db, playlist.id))
      return redirect(routes.youtubePages.playlist.href({ playlistId: playlist.id }), 303)
    },
  },
})
