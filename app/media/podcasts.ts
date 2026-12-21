import * as fs from 'node:fs'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { dataDir } from '../data/db.ts'
import { notify } from '../data/notifications.ts'
import { collections, itemInCollection, mediaItems, podcastInfo, podcasts } from '../data/tables.ts'
import type { Podcast } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { fetchFeed, FeedError } from './feed.ts'
import type { Feed } from './feed.ts'
import { bump } from './versions.ts'

// Downloaded episodes. They can always be downloaded again, so losing them is harmless.
export const podcastsDir = path.join(dataDir, 'podcasts')

// How often each feed is checked for new episodes.
const CHECK_EVERY = 3 * 60 * 60 * 1000

export { FeedError }

// Adds a podcast from its feed URL, with all episodes listed (nothing is downloaded).
export async function addPodcast(db: Database, feedUrl: string): Promise<string> {
  let url = feedUrl.trim()
  try {
    let parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error()
  } catch {
    throw new FeedError('Enter the full feed link, starting with https://.')
  }
  let existing = await db.findOne(podcasts, { where: { feed_url: url } })
  if (existing) throw new FeedError('That podcast is already added.')

  let feed = await fetchFeed(url)
  let id = ulid()
  await db.transaction(async (tx) => {
    await tx.create(collections, {
      id,
      type: 'podcast',
      parent_id: null,
      owner_id: null,
      title: feed.title,
      year: null,
      number: null,
      section: null,
      description: feed.description,
      created_at: Date.now(),
    })
    await tx.create(podcasts, {
      collection_id: id,
      feed_url: url,
      image_url: feed.image,
      link: feed.link,
      author: feed.author,
      auto_download: false,
      checked_at: Date.now(),
      check_error: null,
      hidden_at: null,
    })
  })
  await saveEpisodes(db, id, feed)
  return id
}

// Adds episodes that aren't known yet (matched by the feed's guid). Returns the new item ids.
async function saveEpisodes(db: Database, podcastId: string, feed: Feed): Promise<string[]> {
  let links = await db.findMany(itemInCollection, { where: { collection_id: podcastId } })
  let infos = links.length
    ? await db.findMany(podcastInfo, { where: inList(podcastInfo.item_id, links.map((link) => link.item_id)) })
    : []
  let known = new Set(infos.map((info) => info.feed_id))
  let fresh = feed.episodes.filter((episode) => !known.has(episode.guid))
  let added: string[] = []
  let now = Date.now()

  await db.transaction(async (tx) => {
    for (let episode of fresh) {
      let id = ulid(now)
      await tx.create(mediaItems, {
        id,
        type: 'podcast',
        title: episode.title,
        description: episode.description,
        cover: null,
        // Podcasts are automatic: episodes need no review.
        reviewed: true,
        created_at: now,
        updated_at: now,
      })
      await tx.create(podcastInfo, {
        item_id: id,
        release_date: episode.date,
        feed_id: episode.guid,
        audio_url: episode.audioUrl,
        duration: episode.duration,
        season: episode.season,
        episode: episode.episode,
        download_status: 'none',
        download_path: null,
        download_error: null,
      })
      await tx.create(itemInCollection, { item_id: id, collection_id: podcastId, position: null })
      added.push(id)
    }
  })
  if (added.length > 0) bump('downloads')
  return added
}

// Checks one feed for new episodes. New ones are downloaded when the podcast has auto-download on.
export async function refreshPodcast(db: Database, podcast: Podcast): Promise<number> {
  try {
    let feed = await fetchFeed(podcast.feed_url)
    let added = await saveEpisodes(db, podcast.collection_id, feed)
    await db.update(collections, podcast.collection_id, { title: feed.title, description: feed.description })
    await db.update(podcasts, podcast.collection_id, {
      image_url: feed.image,
      author: feed.author,
      checked_at: Date.now(),
      check_error: null,
    })
    // Only episodes that are new since the last check; never the whole back catalogue.
    // A hidden podcast's new episodes aren't downloaded by themselves.
    if (podcast.auto_download && !podcast.hidden_at && podcast.checked_at !== null) await queueDownloads(db, added)
    if (podcast.checked_at !== null && added.length > 0) {
      await notify(db, { kind: 'new_episodes', title: feed.title, itemIds: added, collectionId: podcast.collection_id })
    }
    return added.length
  } catch (error) {
    await db.update(podcasts, podcast.collection_id, { checked_at: Date.now(), check_error: (error as Error).message })
    throw error
  }
}

export async function queueDownloads(db: Database, itemIds: string[]) {
  for (let id of itemIds) {
    let info = await db.find(podcastInfo, id)
    if (info && (info.download_status === 'none' || info.download_status === 'failed')) {
      await db.update(podcastInfo, id, { download_status: 'queued', download_error: null })
    }
  }
  bump('downloads')
  wakeDownloads?.()
}

export async function deleteDownload(db: Database, itemId: string) {
  let info = await db.find(podcastInfo, itemId)
  if (!info) return
  if (info.download_path) fs.rmSync(path.join(podcastsDir, info.download_path), { force: true })
  await db.update(podcastInfo, itemId, { download_status: 'none', download_path: null, download_error: null })
  bump('downloads')
}

let wakeDownloads: (() => void) | null = null

// How far the running download is (0..1), or null when the size isn't known. For live progress.
let downloading: { itemId: string; progress: number | null } | null = null

export function getCurrentDownload() {
  return downloading
}

// Background work: checks feeds every few hours and downloads queued episodes one at a time.
export function startPodcastWorker(db: Database) {
  fs.mkdirSync(podcastsDir, { recursive: true })

  void (async () => {
    // A download cut off by a restart starts again.
    await db.updateMany(podcastInfo, { download_status: 'queued' }, { where: { download_status: 'downloading' } })
    while (true) {
      let next = await db.findOne(podcastInfo, { where: { download_status: 'queued' } })
      if (!next) {
        await new Promise<void>((resolve) => {
          wakeDownloads = resolve
          setTimeout(resolve, 60_000)
        })
        wakeDownloads = null
        continue
      }
      await download(db, next.item_id)
    }
  })().catch((error) => console.error('Podcast downloads stopped:', error))

  let check = async () => {
    for (let podcast of await db.findMany(podcasts)) {
      if (podcast.checked_at && Date.now() - podcast.checked_at < CHECK_EVERY) continue
      await refreshPodcast(db, podcast).catch(() => {})
    }
  }
  setTimeout(() => void check(), 30_000)
  setInterval(() => void check(), 10 * 60 * 1000)
}

async function download(db: Database, itemId: string) {
  let info = await db.find(podcastInfo, itemId)
  let link = await db.findOne(itemInCollection, { where: { item_id: itemId } })
  if (!info?.audio_url || !link) {
    await db.update(podcastInfo, itemId, { download_status: 'failed', download_error: 'No audio link.' })
    return
  }
  await db.update(podcastInfo, itemId, { download_status: 'downloading' })
  bump('downloads')
  let ext = path.extname(new URL(info.audio_url).pathname).toLowerCase()
  let relative = path.join(link.collection_id, `${itemId}${/^\.(mp3|m4a|aac|ogg|opus|mp4)$/.test(ext) ? ext : '.mp3'}`)
  let target = path.join(podcastsDir, relative)
  let tmp = `${target}.part`
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    let response = await fetch(info.audio_url, {
      headers: { 'User-Agent': 'TMS podcast reader' },
      signal: AbortSignal.timeout(30 * 60_000),
    })
    if (!response.ok || !response.body) throw new Error(`The server answered with an error (${response.status}).`)
    let total = Number(response.headers.get('content-length')) || 0
    let received = 0
    downloading = { itemId, progress: total ? 0 : null }
    let body = Readable.fromWeb(response.body as any)
    body.on('data', (chunk: Buffer) => {
      received += chunk.length
      if (total && downloading) downloading.progress = Math.min(1, received / total)
    })
    await pipeline(body, fs.createWriteStream(tmp))
    fs.renameSync(tmp, target)
    await db.update(podcastInfo, itemId, { download_status: 'done', download_path: relative, download_error: null })
    let item = await db.find(mediaItems, itemId)
    if (item) await notify(db, { kind: 'downloaded', title: item.title, itemIds: [itemId] })
  } catch (error) {
    fs.rmSync(tmp, { force: true })
    await db.update(podcastInfo, itemId, { download_status: 'failed', download_error: (error as Error).message })
  } finally {
    downloading = null
    bump('downloads')
  }
}

// Apple's free podcast directory: search by name, no account needed.
export interface SearchResult {
  title: string
  author: string
  feedUrl: string
  image: string | null
}

export async function searchPodcasts(term: string): Promise<SearchResult[]> {
  let url = `https://itunes.apple.com/search?media=podcast&limit=20&term=${encodeURIComponent(term)}`
  let response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new FeedError(`The search didn't work (${response.status}).`)
  let data = (await response.json()) as { results?: Record<string, string>[] }
  return (data.results ?? [])
    .filter((result) => result.feedUrl)
    .map((result) => ({
      title: result.collectionName,
      author: result.artistName,
      feedUrl: result.feedUrl,
      image: result.artworkUrl100 ?? null,
    }))
}

// Feed links from a Pocket Casts (or any) OPML export.
export function readOpml(xml: string): { title: string; url: string }[] {
  let found: { title: string; url: string }[] = []
  for (let match of xml.matchAll(/<outline\b[^>]*>/gi)) {
    let tag = match[0]
    let url = tag.match(/xmlUrl\s*=\s*"([^"]+)"/i)?.[1]
    let title = tag.match(/text\s*=\s*"([^"]*)"/i)?.[1] ?? ''
    if (url) found.push({ title: decode(title), url: decode(url) })
  }
  return found
}

function decode(value: string): string {
  return value
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}
