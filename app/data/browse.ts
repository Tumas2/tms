import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { routes } from '../routes.ts'
import type { Crumb } from '../actions/document.tsx'
import { getCurrentJob } from './current-job.ts'
import { loadDirectPlayable } from './audio.ts'
import { podcastOfEpisode } from './podcast-data.ts'
import { loadPlacements } from './youtube.ts'
import { loadEpisodeAssignments } from './shows.ts'
import { collections, images, mediaFiles, movieInfo, progress } from './tables.ts'
import type { LibraryType, MediaItem, User } from './tables.ts'

// The browse sections, one per library type.
export const sections: Record<LibraryType, { label: string; href: string }> = {
  movies: { label: 'Movies', href: routes.movies.href() },
  shows: { label: 'Shows', href: routes.shows.href() },
  anime: { label: 'Anime', href: routes.anime.href() },
  audiobooks: { label: 'Audiobooks', href: routes.audiobooks.href() },
  podcasts: { label: 'Podcasts', href: routes.podcasts.href() },
  youtube: { label: 'YouTube', href: routes.youtube.href() },
}

// The section for items that aren't episodes.
export const sectionForItemType = {
  movie: 'movies',
  audiobook: 'audiobooks',
  podcast: 'podcasts',
  youtube: 'youtube',
} as const

export const reviewHref = routes.manage.review.index.href()

// Cover image id per item or show, for lists.
export async function loadCovers(db: Database, owner: 'item' | 'collection', ids: string[]): Promise<Map<string, string>> {
  let result = new Map<string, string>()
  if (ids.length === 0) return result
  let column = owner === 'item' ? images.item_id : images.collection_id
  for (let image of await db.findMany(images, { where: inList(column, ids) })) {
    let key = owner === 'item' ? image.item_id : image.collection_id
    if (image.kind === 'cover' && key) result.set(key, image.id)
  }
  return result
}

export interface Watched {
  position: number
  finished: boolean
}

// The user's progress per item. Empty without a user.
export async function loadWatched(db: Database, user: User | null, itemIds: string[]): Promise<Map<string, Watched>> {
  let result = new Map<string, Watched>()
  if (!user || itemIds.length === 0) return result
  for (let row of await db.findMany(progress, { where: { user_id: user.id } })) {
    if (itemIds.includes(row.item_id)) result.set(row.item_id, { position: Number(row.position), finished: Boolean(row.finished) })
  }
  return result
}

// Each item's total length in seconds (all its files together), where known.
export async function loadDurations(db: Database, itemIds: string[]): Promise<Map<string, number>> {
  let result = new Map<string, number>()
  if (itemIds.length === 0) return result
  for (let file of await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, itemIds) })) {
    if (file.duration !== null) result.set(file.item_id, (result.get(file.item_id) ?? 0) + Number(file.duration))
  }
  return result
}

// What to show for an item that isn't playable yet, e.g. "in queue" or "preparing 41%".
export async function loadNotReadyLabels(db: Database, itemIds: string[]): Promise<Map<string, string>> {
  let result = new Map<string, string>()
  if (itemIds.length === 0) return result
  let files = await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, itemIds) })
  let job = getCurrentJob()
  for (let file of files) {
    let label =
      file.process_status === 'processing'
        ? `preparing${job?.fileId === file.id ? ` ${Math.round(job.progress * 100)}%` : ''}`
        : file.process_status === 'queued'
          ? 'in queue'
          : file.process_status === 'failed'
            ? 'failed'
            : 'not ready'
    if (!result.has(file.item_id) || label !== 'not ready') result.set(file.item_id, label)
  }
  return result
}

// Items that can be played: a file ready for streaming, or audio files that play as they are.
export async function loadReady(db: Database, itemIds: string[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set()
  let files = await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, itemIds) })
  let direct = await loadDirectPlayable(db, files)
  let ready = new Set(files.filter((file) => file.process_status === 'done').map((file) => file.item_id))
  for (let itemId of itemIds) {
    let own = files.filter((file) => file.item_id === itemId)
    if (own.length > 0 && own.every((file) => direct.has(file.id))) ready.add(itemId)
  }
  return ready
}

export function episodeCode(season: number | null, episode: number | null): string {
  if (season === null && episode === null) return ''
  return `S${season ?? '?'}E${episode ?? '?'}`
}

// Where an item sits, e.g. Shows > The Wire > S1E2 The Target. Unreviewed items sit in Manage > New files.
export async function itemCrumbs(db: Database, item: MediaItem): Promise<Crumb[]> {
  if (!item.reviewed && item.type !== 'podcast') {
    return [{ label: 'Manage', href: routes.manage.index.href() }, { label: 'New files', href: reviewHref }, { label: item.title }]
  }
  if (item.type === 'episode') {
    let assignment = (await loadEpisodeAssignments(db, [item.id])).get(item.id)
    let show = assignment?.show
    if (!assignment || !show) return [{ label: 'Manage', href: routes.manage.index.href() }, { label: 'New files', href: reviewHref }, { label: item.title }]
    let section = sections[show.section ?? 'shows']
    return [
      section,
      // To the episode's season.
      { label: show.title, href: routes.showPages.show.href({ showId: show.id }) + (assignment.season === null ? '' : `?season=${assignment.season}`) },
      { label: `${episodeCode(assignment.season, assignment.episode)} ${item.title}`.trim() },
    ]
  }
  if (item.type === 'movie') {
    let info = await db.find(movieInfo, item.id)
    let show = info?.show_id ? await db.find(collections, info.show_id) : null
    let section = sections[info?.section ?? 'movies']
    if (show) return [section, { label: show.title, href: routes.showPages.show.href({ showId: show.id }) }, { label: item.title }]
    return [section, { label: item.title }]
  }
  if (item.type === 'youtube') {
    let channel = (await loadPlacements(db, [item.id])).get(item.id)?.channel
    if (channel) return [sections.youtube, { label: channel.title, href: routes.youtubePages.channel.href({ channelId: channel.id }) }, { label: item.title }]
  }
  if (item.type === 'podcast') {
    let podcast = await podcastOfEpisode(db, item.id)
    if (podcast) return [sections.podcasts, { label: podcast.title, href: routes.podcastPages.show.href({ podcastId: podcast.id }) }, { label: item.title }]
  }
  return [sections[sectionForItemType[item.type]], { label: item.title }]
}
