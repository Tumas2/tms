import { inList, notInList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { loadWatched } from './browse.ts'
import type { Watched } from './browse.ts'
import { collections, itemInCollection, mediaItems, podcastInfo, podcasts, podcastSeen, progress } from './tables.ts'
import type { Collection, MediaItem, Podcast, PodcastInfo, User } from './tables.ts'
import { loadUpNext } from './up-next.ts'

export interface PodcastRow {
  collection: Collection
  podcast: Podcast
  episodes: number
  latest: string | null
}

export async function loadPodcastList(db: Database): Promise<PodcastRow[]> {
  let feeds = await db.findMany(podcasts)
  if (feeds.length === 0) return []
  let shows = await db.findMany(collections, { where: inList(collections.id, feeds.map((feed) => feed.collection_id)), orderBy: ['title', 'asc'] })
  let links = await db.findMany(itemInCollection, { where: inList(itemInCollection.collection_id, shows.map((show) => show.id)) })
  let infos = links.length ? await db.findMany(podcastInfo, { where: inList(podcastInfo.item_id, links.map((link) => link.item_id)) }) : []
  let dateOf = new Map(infos.map((info) => [info.item_id, info.release_date]))
  return shows.map((collection) => {
    let own = links.filter((link) => link.collection_id === collection.id)
    let dates = own.map((link) => dateOf.get(link.item_id)).filter((date): date is string => Boolean(date)).sort()
    return { collection, podcast: feeds.find((feed) => feed.collection_id === collection.id)!, episodes: own.length, latest: dates.at(-1) ?? null }
  })
}

export interface EpisodeRow {
  item: MediaItem
  info: PodcastInfo
  watched: Watched | undefined
  queued: boolean
}

// Episodes of one podcast, newest first.
export async function loadEpisodes(db: Database, podcastId: string, user: User | null): Promise<EpisodeRow[]> {
  let links = await db.findMany(itemInCollection, { where: { collection_id: podcastId } })
  let ids = links.map((link) => link.item_id)
  if (ids.length === 0) return []
  let [items, infos, watched, queue] = await Promise.all([
    db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }),
    db.findMany(podcastInfo, { where: inList(podcastInfo.item_id, ids) }),
    loadWatched(db, user, ids),
    user ? loadUpNext(db, user.id) : Promise.resolve([]),
  ])
  return infos
    .map((info) => ({
      item: items.find((item) => item.id === info.item_id)!,
      info,
      watched: watched.get(info.item_id),
      queued: queue.includes(info.item_id),
    }))
    .filter((row) => row.item)
    .sort((a, b) => (b.info.release_date ?? '').localeCompare(a.info.release_date ?? ''))
}

// The podcast an episode belongs to.
export async function podcastOfEpisode(db: Database, itemId: string): Promise<Collection | null> {
  let links = await db.findMany(itemInCollection, { where: { item_id: itemId } })
  if (links.length === 0) return null
  let found = await db.findMany(collections, { where: inList(collections.id, links.map((link) => link.collection_id)) })
  return found.find((collection) => collection.type === 'podcast') ?? null
}

export function formatDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : ''
}

// Episodes count as new when they arrived after the user last opened the podcast's page and the
// user hasn't started them. A podcast never opened: only episodes found after it was added (not
// the back catalogue that came with it).
export async function newSince(db: Database, user: User, podcast: Collection): Promise<number> {
  let seen = await db.find(podcastSeen, { user_id: user.id, collection_id: podcast.id })
  return seen ? seen.seen_at : podcast.created_at + 60_000
}

// A visit to the podcast's page. Opening it again within half an hour (or the page refreshing
// itself) counts as the same visit, so the New marks stay. Returns the cutoff for those marks.
const SAME_VISIT = 30 * 60_000

export async function markPodcastSeen(db: Database, user: User, podcast: Collection): Promise<number> {
  let key = { user_id: user.id, collection_id: podcast.id }
  let seen = await db.find(podcastSeen, key)
  let now = Date.now()
  if (!seen) {
    await db.create(podcastSeen, { ...key, seen_at: now, previous_seen_at: null })
    return podcast.created_at + 60_000
  }
  if (now - seen.seen_at < SAME_VISIT) {
    await db.update(podcastSeen, key, { seen_at: now })
    return seen.previous_seen_at ?? podcast.created_at + 60_000
  }
  await db.update(podcastSeen, key, { seen_at: now, previous_seen_at: seen.seen_at })
  return seen.seen_at
}

// "N new" per podcast for the Podcasts page.
export async function loadNewCounts(db: Database, user: User | null, podcasts: Collection[]): Promise<Map<string, number>> {
  let result = new Map<string, number>()
  if (!user || podcasts.length === 0) return result
  let links = await db.findMany(itemInCollection, { where: inList(itemInCollection.collection_id, podcasts.map((p) => p.id)) })
  if (links.length === 0) return result
  let ids = links.map((link) => link.item_id)
  let [items, watched] = await Promise.all([db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }), loadWatched(db, user, ids)])
  let created = new Map(items.map((item) => [item.id, item.created_at]))
  for (let podcast of podcasts) {
    let cutoff = await newSince(db, user, podcast)
    let count = links.filter(
      (link) => link.collection_id === podcast.id && (created.get(link.item_id) ?? 0) > cutoff && !watched.has(link.item_id),
    ).length
    if (count > 0) result.set(podcast.id, count)
  }
  return result
}

export interface LatestEpisodeRow extends EpisodeRow {
  podcast: Collection
  imageUrl: string | null
  // When this user's New marks start for the episode's podcast (null without a user).
  newAfter: number | null
}

// Episodes of all podcasts, newest first, a page at a time. hideListened: without the ones the user has listened
// to (hidden by default), except `keep` (just marked: it stays until the page is opened again);
// hidden: how many were left out.
export async function loadLatestEpisodes(
  db: Database,
  user: User | null,
  offset: number,
  limit: number,
  options: { hideListened?: boolean; keep?: string | null } = {},
): Promise<{ rows: LatestEpisodeRow[]; total: number; hidden: number }> {
  let listened =
    options.hideListened && user
      ? (await db.findMany(progress, { where: { user_id: user.id, finished: true } })).map((row) => row.item_id).filter((id) => id !== options.keep)
      : []
  // Hidden podcasts' episodes never show here (Manage podcasts).
  let hiddenPodcasts = (await db.findMany(podcasts)).filter((podcast) => podcast.hidden_at).map((podcast) => podcast.collection_id)
  let ofHidden = hiddenPodcasts.length
    ? (await db.findMany(itemInCollection, { where: inList(itemInCollection.collection_id, hiddenPodcasts) })).map((link) => link.item_id)
    : []
  let where = listened.length || ofHidden.length ? notInList(podcastInfo.item_id, [...listened, ...ofHidden]) : undefined
  let shown = ofHidden.length ? notInList(podcastInfo.item_id, ofHidden) : undefined
  let [all, total, infos] = await Promise.all([
    listened.length ? (shown ? db.query(podcastInfo).where(shown).count() : db.query(podcastInfo).count()) : Promise.resolve(0),
    where ? db.query(podcastInfo).where(where).count() : db.query(podcastInfo).count(),
    db.findMany(podcastInfo, { where, orderBy: ['release_date', 'desc'], limit, offset }),
  ])
  let hidden = listened.length ? all - total : 0
  let ids = infos.map((info) => info.item_id)
  if (ids.length === 0) return { rows: [], total, hidden }
  let [items, links, watched, queue] = await Promise.all([
    db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }),
    db.findMany(itemInCollection, { where: inList(itemInCollection.item_id, ids) }),
    loadWatched(db, user, ids),
    user ? loadUpNext(db, user.id) : Promise.resolve([]),
  ])
  let podcastIds = [...new Set(links.map((link) => link.collection_id))]
  let [shows, feeds] = await Promise.all([
    db.findMany(collections, { where: inList(collections.id, podcastIds) }),
    db.findMany(podcasts, { where: inList(podcasts.collection_id, podcastIds) }),
  ])
  let newAfter = new Map<string, number>()
  if (user) for (let show of shows) if (show.type === 'podcast') newAfter.set(show.id, await newSince(db, user, show))
  let rows = infos.flatMap((info) => {
    let item = items.find((i) => i.id === info.item_id)
    let podcast = shows.find((show) => show.type === 'podcast' && links.some((link) => link.item_id === info.item_id && link.collection_id === show.id))
    if (!item || !podcast) return []
    return [
      {
        item,
        info,
        watched: watched.get(item.id),
        queued: queue.includes(item.id),
        podcast,
        imageUrl: feeds.find((feed) => feed.collection_id === podcast.id)?.image_url ?? null,
        newAfter: newAfter.get(podcast.id) ?? null,
      },
    ]
  })
  return { rows, total, hidden }
}
