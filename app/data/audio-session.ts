import type { Database } from 'remix/data-table'

import { routes } from '../routes.ts'
import type { AudioSession } from '../ui/public/player-store.ts'
import { bookChapters, isDirectPlayable, sortFiles } from './audio.ts'
import { podcastOfEpisode } from './podcast-data.ts'
import { fileTracks } from './relations.ts'
import { loadCovers } from './browse.ts'
import { audiobookInfo, mediaFiles, podcastInfo, podcasts, progress } from './tables.ts'
import type { MediaItem, User } from './tables.ts'
import { loadUpNext } from './up-next.ts'

export interface StartOptions {
  // Start at this second (e.g. a chapter link), or from the beginning.
  at?: number | null
  fromStart?: boolean
}

// Everything the browser's audio player needs for one item: audiobooks (their files, one after
// another) and podcast episodes (downloaded copy or the podcast's own source). Null for video.
export async function buildAudioSession(db: Database, user: User | null, item: MediaItem, options: StartOptions = {}): Promise<AudioSession | null> {
  let saved = user ? await db.find(progress, { user_id: user.id, item_id: item.id }) : null
  let startAt = (duration: number) => {
    if (options.at && options.at > 0) return options.at
    if (options.fromStart || !saved || saved.finished) return 0
    let position = Number(saved.position)
    return position > 5 && (!duration || position < duration - 5) ? position : 0
  }
  let base = {
    itemId: item.id,
    title: item.title,
    itemHref: routes.items.show.href({ itemId: item.id }),
    // Audiobooks have one page, with the player on it; podcasts keep their play page.
    watchHref: item.type === 'audiobook' ? routes.items.show.href({ itemId: item.id }) : routes.watch.show.href({ itemId: item.id }),
    progressUrl: user ? routes.watch.progress.href({ itemId: item.id }) : null,
    // For the phone app's own player, which saves progress itself (tmsApp.audio).
    userId: user?.id ?? null,
    restart: Boolean((options.at && options.at > 0) || options.fromStart),
  }

  if (item.type === 'podcast') {
    let info = await db.find(podcastInfo, item.id)
    if (!info?.audio_url) return null
    let podcast = await podcastOfEpisode(db, item.id)
    let queue = user ? await loadUpNext(db, user.id) : []
    let at = queue.indexOf(item.id)
    let duration = Number(info.duration ?? 0)
    let feed = podcast ? await db.find(podcasts, podcast.id) : null
    return {
      ...base,
      kind: 'podcast',
      subtitle: podcast?.title ?? null,
      cover: feed?.image_url ?? null,
      parts: [{ src: info.download_status === 'done' ? routes.episodes.audio.href({ itemId: item.id }) : info.audio_url, duration }],
      chapters: [],
      startPosition: startAt(duration),
      // When this episode ends, the next one in Up next plays.
      nextItemId: at >= 0 ? (queue[at + 1] ?? null) : null,
    }
  }

  let files = await db.findMany(mediaFiles, { where: { item_id: item.id }, with: { tracks: fileTracks } })
  if (files.length === 0 || !files.every((file) => isDirectPlayable(file.tracks))) return null
  let sorted = sortFiles(files)
  let { chapters, duration } = bookChapters(sorted)
  let book = item.type === 'audiobook' ? await db.find(audiobookInfo, item.id) : null
  let coverId = (await loadCovers(db, 'item', [item.id])).get(item.id)
  return {
    ...base,
    kind: 'book',
    subtitle: book?.author ?? null,
    cover: coverId ? routes.images.show.href({ imageId: coverId, size: 'small' }) : null,
    parts: sorted.map((file) => ({ src: routes.watch.original.href({ fileId: file.id }), duration: Number(file.duration ?? 0) })),
    chapters,
    startPosition: startAt(duration),
    nextItemId: null,
  }
}
