import type { Database } from 'remix/data-table'

import type { Owner } from '../data/images.ts'
import { credits, mediaTags, movieInfo, movieSeries, onlineMatches, people, tags } from '../data/tables.ts'
import type { OnlineMatch, TagKind } from '../data/tables.ts'
import { ulid } from '../data/ulid.ts'
import { hasGenresByHand } from '../data/extras.ts'
import { animeExtras } from './anilist.ts'
import { UserError } from './images.ts'
import { movieExtras, showExtras, tmdbSettings } from './tmdb.ts'
import type { OnlineExtras, PersonCredit } from './tmdb.ts'

// Extras for movies and shows matched online: genres, studio, cast, director or creators, and the
// film series a movie is part of. Fetched in the background (see lookup.ts) for every match that
// doesn't have them yet: right after a match is made (Find online, New show, an import), and once
// for the matches made before this existed. Replaced, never added to, when fetched again.

// At most this many matches are fetched per run.
const PER_RUN = 40

function ownerOf(match: OnlineMatch): Owner {
  return match.item_id ? { itemId: match.item_id } : { collectionId: match.collection_id! }
}

function ownerFields(owner: Owner) {
  return 'itemId' in owner ? { item_id: owner.itemId, collection_id: null } : { item_id: null, collection_id: owner.collectionId }
}

async function tagId(db: Database, kind: TagKind, name: string): Promise<string> {
  let existing = await db.findOne(tags, { where: { kind, name } })
  if (existing) return existing.id
  let id = ulid()
  await db.create(tags, { id, kind, name })
  return id
}

async function personId(db: Database, person: PersonCredit): Promise<string> {
  let existing = person.tmdbId !== null
    ? await db.findOne(people, { where: { tmdb_id: person.tmdbId } })
    : await db.findOne(people, { where: { name: person.name, tmdb_id: null } })
  if (existing) {
    if (existing.name !== person.name) await db.update(people, existing.id, { name: person.name })
    return existing.id
  }
  let id = ulid()
  await db.create(people, { id, name: person.name, tmdb_id: person.tmdbId })
  return id
}

export async function saveExtras(db: Database, owner: Owner, extras: OnlineExtras) {
  let where = 'itemId' in owner ? { item_id: owner.itemId } : { collection_id: owner.collectionId }
  let fields = ownerFields(owner)
  // Genres changed by hand stay as they are (see setGenresByHand).
  let keepGenres = await hasGenresByHand(db, owner)
  let kept = new Set(keepGenres ? (await db.findMany(tags, { where: { kind: 'genre' } })).map((t) => t.id) : [])
  for (let link of await db.findMany(mediaTags, { where })) {
    if (!kept.has(link.tag_id)) await db.deleteMany(mediaTags, { where: { ...where, tag_id: link.tag_id } })
  }
  let position = 100
  let kinds = keepGenres ? ([['studio', extras.studios]] as const) : ([['genre', extras.genres], ['studio', extras.studios]] as const)
  for (let [kind, names] of kinds) {
    for (let name of [...new Set(names)]) await db.create(mediaTags, { tag_id: await tagId(db, kind, name), ...fields, position: position++ })
  }
  await db.deleteMany(credits, { where })
  let roles = [['director', extras.directors], ['creator', extras.creators], ['cast', extras.cast]] as const
  for (let [role, list] of roles) {
    let seen = new Set<string>()
    for (let [i, person] of list.entries()) {
      let id = await personId(db, person)
      if (seen.has(id)) continue
      seen.add(id)
      await db.create(credits, { person_id: id, ...fields, role, character: person.character, position: i })
    }
  }
  if ('itemId' in owner && (await db.find(movieInfo, owner.itemId))) {
    let seriesId: string | null = null
    if (extras.series) {
      let series = await db.findOne(movieSeries, { where: { tmdb_id: extras.series.tmdbId } })
      seriesId = series?.id ?? ulid()
      if (series) await db.update(movieSeries, series.id, { title: extras.series.title })
      else await db.create(movieSeries, { id: seriesId, tmdb_id: extras.series.tmdbId, title: extras.series.title })
    }
    await db.update(movieInfo, owner.itemId, { series_id: seriesId })
  }
}

async function fetchExtras(db: Database, match: OnlineMatch): Promise<OnlineExtras> {
  let id = Number(match.external_id)
  if (match.source === 'anilist') return animeExtras(id)
  return match.item_id ? movieExtras(db, id) : showExtras(db, id)
}

// One run: the matches without extras yet. TMDB matches wait for a TMDB key.
export async function fillExtras(db: Database): Promise<boolean> {
  let hasKey = Boolean((await tmdbSettings(db)).key)
  let waiting = (await db.findMany(onlineMatches)).filter((m) => m.details_at === null && (hasKey || m.source === 'anilist')).slice(0, PER_RUN)
  for (let match of waiting) {
    try {
      await saveExtras(db, ownerOf(match), await fetchExtras(db, match))
    } catch (error) {
      // Unreachable, or slowed down: next time.
      if (error instanceof UserError) {
        console.error(`Getting genres and people (${match.source} ${match.external_id}): ${error.message}`)
        return false
      }
      throw error
    }
    await db.update(onlineMatches, match.id, { details_at: Date.now() })
  }
  return waiting.length === PER_RUN
}
