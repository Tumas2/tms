import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { routes } from '../routes.ts'
import type { QueueEntry } from '../ui/public/player-store.ts'
import { loadWatched } from './browse.ts'
import { podcastOfEpisode } from './podcast-data.ts'
import { mediaItems, podcastInfo, podcasts } from './tables.ts'
import type { User } from './tables.ts'
import { loadUpNext } from './up-next.ts'

// A user's Up next with what the queue panel and the Podcasts page show for each episode.
export async function loadQueueEntries(db: Database, user: User): Promise<QueueEntry[]> {
  let ids = await loadUpNext(db, user.id)
  if (ids.length === 0) return []
  let [items, infos, watched] = await Promise.all([
    db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }),
    db.findMany(podcastInfo, { where: inList(podcastInfo.item_id, ids) }),
    loadWatched(db, user, ids),
  ])
  let entries: QueueEntry[] = []
  for (let id of ids) {
    let item = items.find((i) => i.id === id)
    if (!item) continue
    let info = infos.find((i) => i.item_id === id)
    let podcast = await podcastOfEpisode(db, id)
    let feed = podcast ? await db.find(podcasts, podcast.id) : null
    let seen = watched.get(id)
    entries.push({
      itemId: id,
      title: item.title,
      podcast: podcast?.title ?? null,
      podcastHref: podcast ? routes.podcastPages.show.href({ podcastId: podcast.id }) : null,
      cover: feed?.image_url ?? null,
      duration: info?.duration ? Number(info.duration) : null,
      position: seen && !seen.finished ? seen.position : 0,
      downloaded: info?.download_status === 'done',
    })
  }
  return entries
}
