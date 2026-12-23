import type { Database } from 'remix/data-table'

import { collections, games, mediaItems, movieInfo, songs } from './tables.ts'

// The sections with nothing in them: they're not in the menu (app/ui/shell.tsx) until something is. A TMS with nothing at
// all yet shows them all, so it's clear what it can do.

export type SectionKey = 'movies' | 'shows' | 'anime' | 'music' | 'audiobooks' | 'podcasts' | 'youtube' | 'games'

export async function emptySections(db: Database): Promise<SectionKey[]> {
  let movie = (section: 'movies' | 'anime') => db.findOne(movieInfo, { where: { section } })
  let show = (section: 'shows' | 'anime') => db.findOne(collections, { where: { type: 'show', section } })
  let found: [SectionKey, unknown][] = await Promise.all([
    movie('movies').then((row) => ['movies', row] as [SectionKey, unknown]),
    show('shows').then((row) => ['shows', row] as [SectionKey, unknown]),
    Promise.all([movie('anime'), show('anime')]).then((rows) => ['anime', rows[0] ?? rows[1]] as [SectionKey, unknown]),
    db.findMany(songs, { limit: 1 }).then((rows) => ['music', rows[0]] as [SectionKey, unknown]),
    db.findOne(mediaItems, { where: { type: 'audiobook' } }).then((row) => ['audiobooks', row] as [SectionKey, unknown]),
    db.findOne(collections, { where: { type: 'podcast' } }).then((row) => ['podcasts', row] as [SectionKey, unknown]),
    db.findOne(collections, { where: { type: 'channel' } }).then((row) => ['youtube', row] as [SectionKey, unknown]),
    db.findMany(games, { limit: 1 }).then((rows) => ['games', rows[0]] as [SectionKey, unknown]),
  ])
  let empty = found.filter(([, row]) => !row).map(([key]) => key)
  return empty.length === found.length ? [] : empty
}
