import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { bookChapters, sortFiles, parseTags } from './audio.ts'
import { episodeCode, loadCovers } from './browse.ts'
import { formatDate } from './podcast-data.ts'
import { loadEpisodeAssignments } from './shows.ts'
import { consoleById } from './consoles.ts'
import { albumArtist, albumHref, artistHref } from './music-player.ts'
import { coverHref, songPlayable } from './music.ts'
import { audiobookInfo, collections, gameFiles, games, images, itemInCollection, mediaFiles, mediaItems, movieInfo, podcastInfo, podcasts, songs } from './tables.ts'
import type { Collection, Game, MediaItem, Song, User } from './tables.ts'
import { loadUpNext } from './up-next.ts'
import { loadPlacements } from './youtube.ts'
import { routes } from '../routes.ts'

// Search across everything we store: titles, descriptions and show notes, authors and narrators,
// chapter titles and the files' own tags. Matching ignores case and accents ("pokemon" finds
// "Pokémon"), and every word has to be found somewhere in the same thing. The data is small
// (a few thousand rows), so it's matched in memory rather than with an index.

export const searchGroups = [
  { key: 'movies', label: 'Movies' },
  { key: 'shows', label: 'Shows' },
  { key: 'episodes', label: 'Episodes' },
  { key: 'artists', label: 'Artists' },
  { key: 'albums', label: 'Albums' },
  { key: 'songs', label: 'Songs' },
  { key: 'audiobooks', label: 'Audiobooks' },
  { key: 'podcasts', label: 'Podcasts' },
  { key: 'podcast-episodes', label: 'Podcast episodes' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'games', label: 'Games' },
] as const
export type SearchGroup = (typeof searchGroups)[number]['key']

export interface SearchHit {
  group: SearchGroup
  id: string
  title: string
  href: string
  // Played straight from the results (episodes, chapters).
  playHref: string | null
  // A line under the title, e.g. "<show> · S1E2" or "<podcast> · 12 Mar 2026".
  sub: string
  // Where the words were found when it isn't the title, e.g. "in the show notes", and the text around them.
  where: string | null
  snippet: string | null
  imageId?: string
  imageUrl?: string | null
  queued: boolean
  score: number
  // A song: it plays in the music player, in a list of the search's songs.
  musicList?: string
}

interface Field {
  // null: the title.
  label: string | null
  text: string
  // A chapter to jump to.
  start?: number
}

interface Candidate {
  group: SearchGroup
  id: string
  title: string
  fields: Field[]
  item?: MediaItem
  collection?: Collection
  game?: Game
  // Music: a song, an album (its songs), an artist (one of their songs).
  song?: Song
  album?: { artist: string | null; name: string; cover: Song | null; count: number }
  artist?: { name: string; cover: Song | null; count: number }
}

// Lower case without accents, for comparing.
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export function queryWords(query: string): string[] {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))]
}

// The parts of a text with the query words marked, for highlighting. Works on the original text,
// so accents and case stay as they were.
export function markWords(text: string, words: string[]): { text: string; hit: boolean }[] {
  if (words.length === 0) return [{ text, hit: false }]
  // The folded text, and for each of its characters the position in the original.
  let folded = ''
  let origin: number[] = []
  let i = 0
  for (let char of text) {
    let f = fold(char)
    folded += f
    for (let n = 0; n < f.length; n++) origin.push(i)
    i += char.length
  }
  origin.push(text.length)
  let marked = new Array<boolean>(text.length).fill(false)
  for (let word of words) {
    let at = folded.indexOf(word)
    while (at !== -1) {
      for (let k = origin[at]; k < origin[at + word.length]; k++) marked[k] = true
      at = folded.indexOf(word, at + word.length)
    }
  }
  let parts: { text: string; hit: boolean }[] = []
  for (let k = 0; k < text.length; k++) {
    let last = parts[parts.length - 1]
    if (last && last.hit === marked[k]) last.text += text[k]
    else parts.push({ text: text[k], hit: marked[k] })
  }
  return parts
}

// About 160 characters around the first word found, on one line.
export function snippet(text: string, words: string[]): string {
  let flat = text.replace(/\s+/g, ' ').trim()
  let folded = fold(flat)
  let at = Math.min(...words.map((word) => folded.indexOf(word)).filter((n) => n >= 0))
  if (!Number.isFinite(at) || flat.length <= 160) return flat
  // fold() can change lengths slightly (rare letters); close enough for picking a window.
  let start = Math.max(0, at - 50)
  let end = Math.min(flat.length, start + 160)
  if (start > 0) start = flat.indexOf(' ', start) + 1 || start
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`
}

// How well a candidate matches: 0 is no match. The title counts most.
export function scoreFields(fields: Field[], words: string[]): { score: number; field: Field | null } {
  let folded = fields.map((field) => fold(field.text))
  if (!words.every((word) => folded.some((text) => text.includes(word)))) return { score: 0, field: null }
  let title = folded[0] ?? ''
  let inTitle = words.filter((word) => title.includes(word)).length
  let score = 1 + inTitle * 2
  if (inTitle === words.length) score += 4
  if (title.startsWith(words.join(' '))) score += 2
  if (title === words.join(' ')) score += 4
  // Shown under the result: the other field with the most words the title doesn't have (the first, on a tie).
  let missing = words.filter((word) => !title.includes(word))
  let index = -1
  let best = 0
  folded.forEach((text, i) => {
    let found = i > 0 ? missing.filter((word) => text.includes(word)).length : 0
    if (found > best) [index, best] = [i, found]
  })
  return { score, field: index > 0 ? fields[index] : null }
}

function tagText(tags: Record<string, string>): string {
  return Object.values(tags).filter((value) => typeof value === 'string').join(' · ')
}

export async function search(db: Database, user: User | null, query: string): Promise<SearchHit[]> {
  let words = queryWords(query)
  if (words.length === 0) return []

  let [items, books, movies, files, shelves, feeds, allGames, romFiles, allSongs] = await Promise.all([
    db.findMany(mediaItems),
    db.findMany(audiobookInfo),
    db.findMany(movieInfo),
    db.findMany(mediaFiles),
    db.findMany(collections),
    db.findMany(podcasts),
    db.findMany(games),
    db.findMany(gameFiles),
    db.findMany(songs, { where: { status: 'ok' } }),
  ])
  let bookById = new Map(books.map((row) => [row.item_id, row]))
  let filesByItem = new Map<string, typeof files>()
  for (let file of files) filesByItem.set(file.item_id, [...(filesByItem.get(file.item_id) ?? []), file])
  let feedById = new Map(feeds.map((row) => [row.collection_id, row]))

  let candidates: Candidate[] = []
  let groupFor = { movie: 'movies', episode: 'episodes', audiobook: 'audiobooks', podcast: 'podcast-episodes', youtube: 'youtube' } as const
  for (let item of items) {
    // New files waiting for review aren't in the library yet (podcast episodes need no review).
    if (!item.reviewed && item.type !== 'podcast') continue
    let fields: Field[] = [{ label: null, text: item.title }]
    let book = bookById.get(item.id)
    if (book?.author) fields.push({ label: 'by', text: book.author })
    if (book?.narrator) fields.push({ label: 'read by', text: book.narrator })
    if (item.description) fields.push({ label: item.type === 'podcast' ? 'in the show notes' : 'in the description', text: item.description })
    let own = sortFiles(filesByItem.get(item.id) ?? [])
    if (item.type === 'audiobook') {
      for (let chapter of bookChapters(own).chapters) fields.push({ label: 'chapter', text: chapter.title, start: chapter.start })
    }
    let tags = own.map((file) => tagText(parseTags(file))).filter(Boolean)
    if (tags.length) fields.push({ label: "in the file's details", text: [...new Set(tags)].join(' · ') })
    candidates.push({ group: groupFor[item.type], id: item.id, title: item.title, fields, item })
  }
  for (let collection of shelves) {
    // Seasons are found through their show; personal playlists (Up next) aren't searched.
    if (collection.type === 'season' || collection.type === 'watch_later' || collection.owner_id !== null) continue
    let fields: Field[] = [{ label: null, text: collection.title }]
    let feed = feedById.get(collection.id)
    if (feed?.author) fields.push({ label: 'by', text: feed.author })
    if (collection.description) fields.push({ label: 'in the description', text: collection.description })
    let group: SearchGroup = collection.type === 'show' ? 'shows' : collection.type === 'podcast' ? 'podcasts' : 'youtube'
    candidates.push({ group, id: collection.id, title: collection.title, fields, collection })
  }

  // Games with files (as in the Games section): the title, its other names, the description and the genres.
  let withFiles = new Set(romFiles.map((file) => file.game_id))
  for (let game of allGames) {
    if (!withFiles.has(game.id)) continue
    let fields: Field[] = [{ label: null, text: game.title }]
    if (game.other_names) fields.push({ label: 'as another name', text: game.other_names.split('\n').join(' · ') })
    if (game.description) fields.push({ label: 'in the description', text: game.description })
    if (game.genres) fields.push({ label: 'in the genres', text: game.genres })
    candidates.push({ group: 'games', id: game.id, title: game.title, fields, game })
  }

  // Music: songs by title, artist and album; albums and artists by name.
  let albums = new Map<string, NonNullable<Candidate['album']>>()
  let artists = new Map<string, NonNullable<Candidate['artist']>>()
  for (let song of allSongs) {
    let fields: Field[] = [{ label: null, text: song.title }]
    if (song.artist) fields.push({ label: 'by', text: song.artist })
    if (song.album) fields.push({ label: 'on', text: song.album })
    candidates.push({ group: 'songs', id: song.id, title: song.title, fields, song })
    let owner = albumArtist(song)
    if (song.album) {
      let key = `${fold(owner ?? '')}\u0000${fold(song.album)}`
      let album = albums.get(key) ?? { artist: owner, name: song.album, cover: null, count: 0 }
      album.count++
      if (!album.cover && song.cover) album.cover = song
      albums.set(key, album)
    }
    if (owner) {
      let artist = artists.get(fold(owner)) ?? { name: owner, cover: null, count: 0 }
      artist.count++
      if (!artist.cover && song.cover) artist.cover = song
      artists.set(fold(owner), artist)
    }
  }
  for (let [key, album] of albums) {
    let fields: Field[] = [{ label: null, text: album.name }]
    if (album.artist) fields.push({ label: 'by', text: album.artist })
    candidates.push({ group: 'albums', id: `album:${key}`, title: album.name, fields, album })
  }
  for (let [key, artist] of artists) candidates.push({ group: 'artists', id: `artist:${key}`, title: artist.name, fields: [{ label: null, text: artist.name }], artist })

  let matched = candidates
    .map((candidate) => ({ candidate, ...scoreFields(candidate.fields, words) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.candidate.title.localeCompare(b.candidate.title))

  return describe(db, user, matched, words, { items, movies, shelves, feeds })
}

// Links, lines and covers for the matches.
async function describe(
  db: Database,
  user: User | null,
  matched: { candidate: Candidate; score: number; field: Field | null }[],
  words: string[],
  loaded: {
    items: MediaItem[]
    movies: { item_id: string; year: number | null }[]
    shelves: Collection[]
    feeds: { collection_id: string; image_url: string | null; author: string | null }[]
  },
): Promise<SearchHit[]> {
  let itemIds = matched.flatMap((row) => (row.candidate.item ? [row.candidate.item.id] : []))
  let collectionIds = matched.flatMap((row) => (row.candidate.collection ? [row.candidate.collection.id] : []))
  let episodeIds = matched.filter((row) => row.candidate.group === 'episodes').map((row) => row.candidate.id)
  let videoIds = matched.filter((row) => row.candidate.group === 'youtube' && row.candidate.item).map((row) => row.candidate.id)
  let podcastEpisodeIds = matched.filter((row) => row.candidate.group === 'podcast-episodes').map((row) => row.candidate.id)
  let [itemCovers, collectionCovers, assignments, placements, links, infos, queue] = await Promise.all([
    loadCovers(db, 'item', itemIds),
    loadCovers(db, 'collection', collectionIds),
    loadEpisodeAssignments(db, episodeIds),
    loadPlacements(db, videoIds),
    podcastEpisodeIds.length ? db.findMany(itemInCollection, { where: inList(itemInCollection.item_id, podcastEpisodeIds) }) : [],
    podcastEpisodeIds.length ? db.findMany(podcastInfo, { where: inList(podcastInfo.item_id, podcastEpisodeIds) }) : [],
    user ? loadUpNext(db, user.id) : [],
  ])
  let yearOf = new Map(loaded.movies.map((row) => [row.item_id, row.year]))
  let shelfById = new Map(loaded.shelves.map((row) => [row.id, row]))
  let feedById = new Map(loaded.feeds.map((row) => [row.collection_id, row]))
  let infoById = new Map(infos.map((row) => [row.item_id, row]))
  let queued = new Set(queue)
  let gameIds = matched.flatMap((row) => (row.candidate.game ? [row.candidate.game.id] : []))
  let gameCovers = new Map(
    (gameIds.length ? await db.findMany(images, { where: inList(images.game_id, gameIds) }) : [])
      .filter((image) => image.kind === 'cover')
      .map((image) => [image.game_id!, image.id]),
  )

  return matched.map(({ candidate, score, field }) => {
    let hit: SearchHit = {
      group: candidate.group,
      id: candidate.id,
      title: candidate.title,
      href: '',
      playHref: null,
      sub: '',
      where: field?.label ?? null,
      snippet: field ? snippet(field.text, words) : null,
      queued: queued.has(candidate.id),
      score,
    }
    let { item, collection, game, song, album, artist } = candidate
    if (song) {
      let owner = albumArtist(song)
      hit.href = song.album ? albumHref(owner, song.album) : owner ? artistHref(owner) : routes.musicPages.index.href()
      hit.sub = ['Song', song.artist, song.album].filter(Boolean).join(' · ')
      hit.imageUrl = coverHref(song)
      if (songPlayable(song)) hit.musicList = `search:${encodeURIComponent(words.join(' '))}`
      hit.where = null
      hit.snippet = null
      return hit
    }
    if (album) {
      hit.href = albumHref(album.artist, album.name)
      hit.sub = ['Album', album.artist, `${album.count} ${album.count === 1 ? 'song' : 'songs'}`].filter(Boolean).join(' · ')
      hit.imageUrl = album.cover ? coverHref(album.cover) : null
      hit.where = null
      hit.snippet = null
      return hit
    }
    if (artist) {
      hit.href = artistHref(artist.name)
      hit.sub = `Artist · ${artist.count} ${artist.count === 1 ? 'song' : 'songs'}`
      hit.imageUrl = artist.cover ? coverHref(artist.cover) : null
      return hit
    }
    if (game) {
      hit.href = routes.gamePages.show.href({ gameId: game.id })
      hit.sub = [consoleById(game.console).name, game.year].filter(Boolean).join(' · ')
      hit.imageId = gameCovers.get(game.id)
      return hit
    }
    if (collection) {
      if (collection.type === 'show') {
        hit.href = routes.showPages.show.href({ showId: collection.id })
        hit.sub = [collection.section === 'anime' ? 'Anime' : 'Show', collection.year].filter(Boolean).join(' · ')
        hit.imageId = collectionCovers.get(collection.id)
      } else if (collection.type === 'podcast') {
        let feed = feedById.get(collection.id)
        hit.href = routes.podcastPages.show.href({ podcastId: collection.id })
        hit.sub = feed?.author ?? 'Podcast'
        hit.imageUrl = feed?.image_url ?? null
      } else if (collection.type === 'channel') {
        hit.href = routes.youtubePages.channel.href({ channelId: collection.id })
        hit.sub = 'Channel'
        hit.imageId = collectionCovers.get(collection.id)
      } else {
        let channel = collection.parent_id ? shelfById.get(collection.parent_id) : undefined
        hit.href = routes.youtubePages.playlist.href({ playlistId: collection.id })
        hit.sub = ['Playlist', channel?.title].filter(Boolean).join(' · ')
        hit.imageId = collectionCovers.get(collection.id)
      }
      return hit
    }
    item = item!
    hit.href = routes.items.show.href({ itemId: item.id })
    hit.imageId = itemCovers.get(item.id)
    if (item.type === 'movie') {
      hit.sub = String(yearOf.get(item.id) ?? 'Movie')
    } else if (item.type === 'episode') {
      let at = assignments.get(item.id)
      hit.sub = [at?.show?.title, episodeCode(at?.season ?? null, at?.episode ?? null)].filter(Boolean).join(' · ') || 'Episode'
      hit.playHref = routes.watch.show.href({ itemId: item.id })
    } else if (item.type === 'audiobook') {
      hit.sub = candidate.fields.find((f) => f.label === 'by')?.text ?? 'Audiobook'
      if (field?.start !== undefined) hit.playHref = `${routes.watch.show.href({ itemId: item.id })}?t=${Math.floor(field.start)}`
    } else if (item.type === 'youtube') {
      hit.sub = placements.get(item.id)?.channel?.title ?? 'Video'
      hit.playHref = routes.watch.show.href({ itemId: item.id })
    } else {
      let podcast = links.map((link) => link.item_id === item!.id && shelfById.get(link.collection_id)).find((c) => c && c.type === 'podcast')
      let info = infoById.get(item.id)
      hit.sub = [podcast ? podcast.title : null, info?.release_date ? formatDate(info.release_date) : null]
        .filter(Boolean)
        .join(' · ')
      if (podcast) {
        hit.href = `${routes.podcastPages.show.href({ podcastId: podcast.id })}#e-${item.id}`
        hit.imageUrl = feedById.get(podcast.id)?.image_url ?? null
      }
      hit.playHref = routes.watch.show.href({ itemId: item.id })
    }
    return hit
  })
}
