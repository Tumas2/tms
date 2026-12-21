import { UserError } from './images.ts'
import { CAST_SIZE } from './tmdb.ts'
import type { OnlineExtras } from './tmdb.ts'

// AniList (anilist.co): titles, descriptions and pictures for anime shows. Free, no account or key.
// It has no episode names or descriptions, so an anime show's episodes keep the names given in TMS.
// Each season of a show is its own entry there.

const ENDPOINT = 'https://graphql.anilist.co'

export interface AnimeResult {
  id: number
  title: string
  // The romaji title, when the English one is shown and it's different.
  originalTitle: string | null
  year: number | null
  // TV, Movie, OVA…, and how many episodes.
  format: string | null
  episodes: number | null
  overview: string
  // Full addresses of the pictures.
  poster: string | null
  backdrop: string | null
  votes: number
}

interface RawMedia {
  id: number
  title: { english: string | null; romaji: string | null }
  startDate: { year: number | null } | null
  format: string | null
  episodes: number | null
  description: string | null
  coverImage: { extraLarge: string | null; large: string | null } | null
  bannerImage: string | null
  popularity: number | null
}

const FIELDS = `id title { english romaji } startDate { year } format episodes description(asHtml: false)
  coverImage { extraLarge large } bannerImage popularity`

const FORMATS: Record<string, string> = { TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music' }

// AniList's descriptions have a few HTML tags (<br>, <i>) even as plain text.
export function plainDescription(text: string | null): string {
  return (text ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function toResult(raw: RawMedia): AnimeResult {
  let title = raw.title.english || raw.title.romaji || ''
  let romaji = raw.title.romaji
  return {
    id: raw.id,
    title,
    originalTitle: romaji && romaji !== title ? romaji : null,
    year: raw.startDate?.year ?? null,
    format: raw.format ? (FORMATS[raw.format] ?? raw.format) : null,
    episodes: raw.episodes,
    overview: plainDescription(raw.description),
    poster: raw.coverImage?.extraLarge ?? raw.coverImage?.large ?? null,
    backdrop: raw.bannerImage,
    votes: raw.popularity ?? 0,
  }
}

async function request<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  let response: Response
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new UserError("Couldn't reach AniList. Is the server connected to the internet?")
  }
  if (response.status === 429) throw new UserError('AniList asks us to slow down. Try again in a minute.')
  if (response.status === 404) throw new UserError("AniList doesn't have that one.")
  if (!response.ok) throw new UserError(`AniList answered with an error (${response.status}). Try again in a minute.`)
  let body = (await response.json()) as { data?: T; errors?: { message: string }[] }
  if (!body.data) throw new UserError(`AniList answered with an error: ${body.errors?.[0]?.message ?? 'unknown'}.`)
  return body.data
}

export async function searchAnime(query: string): Promise<AnimeResult[]> {
  let data = await request<{ Page: { media: RawMedia[] } }>(
    `query ($search: String) { Page(perPage: 12) { media(search: $search, type: ANIME, sort: SEARCH_MATCH, isAdult: false) { ${FIELDS} } } }`,
    { search: query },
  )
  return data.Page.media.map(toResult)
}

export async function animeDetails(id: number): Promise<AnimeResult> {
  let data = await request<{ Media: RawMedia | null }>(`query ($id: Int) { Media(id: $id, type: ANIME) { ${FIELDS} } }`, { id })
  if (!data.Media) throw new UserError("AniList doesn't have that one.")
  return toResult(data.Media)
}

export function anilistPage(id: number): string {
  return `https://anilist.co/anime/${id}`
}

// Genres, the main studio(s), the director and the main voice cast (Japanese).
export async function animeExtras(id: number): Promise<OnlineExtras> {
  type Raw = {
    genres: string[] | null
    studios: { nodes: { name: string }[] } | null
    staff: { edges: { role: string; node: { name: { full: string } } }[] } | null
    characters: { edges: { node: { name: { full: string } }; voiceActors: { name: { full: string } }[] }[] } | null
  }
  let data = await request<{ Media: Raw | null }>(
    `query ($id: Int) { Media(id: $id, type: ANIME) {
      genres
      studios(isMain: true) { nodes { name } }
      staff(perPage: 25, sort: RELEVANCE) { edges { role node { name { full } } } }
      characters(perPage: ${CAST_SIZE}, sort: [ROLE, RELEVANCE]) { edges { node { name { full } } voiceActors(language: JAPANESE) { name { full } } } }
    } }`,
    { id },
  )
  let media = data.Media
  if (!media) throw new UserError("AniList doesn't have that one.")
  return {
    genres: media.genres ?? [],
    studios: (media.studios?.nodes ?? []).map((s) => s.name),
    cast: (media.characters?.edges ?? []).flatMap((e) =>
      e.voiceActors[0] ? [{ name: e.voiceActors[0].name.full, tmdbId: null, character: e.node.name.full }] : [],
    ),
    directors: (media.staff?.edges ?? [])
      .filter((e) => /^director\b/i.test(e.role))
      .map((e) => ({ name: e.node.name.full, tmdbId: null, character: null })),
    creators: [],
    series: null,
  }
}
