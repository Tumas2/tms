// Guesses from file names: what to search TMDB for, and an episode's show, season and number.
// Plain text work, no server-only imports.

const VIDEO_EXTENSION = /\.(mkv|mp4|m4v|avi|mov|webm|ts|wmv|mpg|mpeg)$/i

const JUNK = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?|dv|bluray|blu-ray|bdrip|brrip|webrip|web-dl|webdl|web|hdtv|dvdrip|dvd|bd|remux|x264|x265|h\.?264|h\.?265|hevc|avc|aac|ac3|dts|ddp?5\.1|atmos|10bit|proper|repack|extended|unrated|remastered|multi|subs?|dual audio)\b/i

// "Some.Show.S01E03.1080p.x264-GROUP.mkv" → "Some Show". "Heat (1995).mkv" → "Heat", 1995.
export function searchTerms(title: string): { query: string; year: number | null } {
  let text = title
    .normalize('NFKC')
    .replace(VIDEO_EXTENSION, '')
    // A year in square brackets counts like one in round ones: "Spectre.[2015]".
    .replace(/\[((?:19|20)\d\d)\]/g, '($1)')
    // [Group] and {tags}.
    .replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ')
    // A number in a collection: "25. Spectre".
    .replace(/^\s*\d{1,3}\s*[.)]\s+/, '')
  // Dots and underscores are spaces in scene names, unless the title already has spaces.
  if (!/\s/.test(text.trim()) || /[._]\w+[._]\w+[._]/.test(text)) text = text.replace(/[._]+/g, ' ')
  // Everything after an episode code, a season, the year or a quality tag is release info.
  let episode = text.search(/\bS\d{1,2}\s?E\d{1,4}\b|\bS\d{1,2}\b|\bseason\s*\d+|\b\d{1,2}x\d{2}\b|\s-\s\d{1,4}\b/i)
  if (episode > 0) text = text.slice(0, episode)
  let year: number | null = null
  // "(1995)", else the last year after the start ("Blade.Runner.2049.2017…" is 2017; "1917" is a title).
  let inBrackets = text.match(/\((19\d\d|20\d\d)\)/)
  let found = inBrackets?.index ? inBrackets : [...text.matchAll(/\b(19\d\d|20\d\d)\b/g)].filter((m) => m.index > 0).at(-1)
  if (found?.index) {
    year = Number(found[1])
    text = text.slice(0, found.index)
  }
  let junk = text.search(JUNK)
  if (junk > 0) text = text.slice(0, junk)
  let query = text.replace(/[\s\-–—:,(]+$/, '').replace(/\s+/g, ' ').trim()
  return { query: query || title.replace(VIDEO_EXTENSION, '').trim(), year }
}

// What to search for a movie: its file name, then its folder (for files named "output_sample.mp4").
export function movieSearches(relativePath: string): { query: string; year: number | null }[] {
  let parts = relativePath.split('/')
  let searches = [searchTerms(parts.at(-1)!)]
  if (parts.length > 1) {
    let folder = searchTerms(spaced(parts.at(-2)!))
    if (folder.query.toLowerCase() !== searches[0].query.toLowerCase()) searches.push(folder)
  }
  return searches
}

export interface EpisodeGuess {
  show: string
  year: number | null
  season: number | null
  episode: number | null
}

// "some-show" → "some show".
function spaced(folder: string): string {
  return /\s/.test(folder) ? folder : folder.replace(/[-_.]+/g, ' ')
}

// A show name worth searching for: not empty, not just a number, "Episode" or a folder of extras.
function usable(name: string): boolean {
  let trimmed = name.trim()
  return /[a-z]{3,}/i.test(trimmed) && !/^(episodes?|ep|season|s\d+|disc|dvd|nc|ncop|nced|extras?|bonus|featurettes?|specials?|samples?|subs?|ova)\b/i.test(trimmed)
}

// A show's name for comparing: lower case, without accents and punctuation.
export function showKey(name: string): string {
  return normalized(name)
}

function normalized(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

// The likeliest of TMDB's results: the same title counts most, then the same year, then how well
// known it is (so "A New Hope" finds Star Wars, not a TV movie with those words in its title).
export function bestMatch<T extends { title: string; originalTitle: string | null; year: number | null; votes: number }>(
  results: T[],
  query: string,
  year: number | null,
): T | null {
  let wanted = normalized(query)
  let score = (r: T) =>
    (normalized(r.title) === wanted || (r.originalTitle !== null && normalized(r.originalTitle) === wanted) ? 100 : 0) +
    (year !== null && r.year === year ? 50 : 0) +
    (year !== null && r.year !== null && Math.abs(r.year - year) === 1 ? 20 : 0) +
    Math.log10(1 + r.votes) * 5
  return results.toSorted((a, b) => score(b) - score(a))[0] ?? null
}

// The show, season and episode of a file in a Shows or Anime folder, from its name and folders.
// "Some Show (1999) S03E04 (…).mkv" → Some Show, 1999, 3, 4. "Some Anime/Episode 39.mkv" →
// Some Anime, season 1, 39. "[Group] Some Anime S2 - 02 (BD 1080p).mkv" → Some Anime, 2, 2.
export function guessEpisode(relativePath: string): EpisodeGuess {
  let parts = relativePath.split('/')
  let file = parts.at(-1)!.replace(VIDEO_EXTENSION, '').normalize('NFKC')
  let folders = parts.slice(0, -1).reverse()
  let season: number | null = null
  let episode: number | null = null
  let before = ''
  // An episode number may have a version or a part after it: "01v3", "53A".
  let patterns: [RegExp, 'se' | 'e'][] = [
    [/^(.*?)\bS(\d{1,2})[\s._-]?E(\d{1,4})(?:v\d+|[ab])?\b/i, 'se'],
    [/^(.*?)\b(\d{1,2})x(\d{2,3})\b/i, 'se'],
    [/^(.*?)\bS(\d{1,2})\s*-\s*(\d{1,4})(?:v\d+|[ab])?\b/i, 'se'],
    [/^(.*?)\s-\s(\d{1,4})(?:v\d+|[ab])?\b/i, 'e'],
    [/^(.*?)\b(?:episode|ep)[\s._-]*(\d{1,4})(?:v\d+|[ab])?\b/i, 'e'],
  ]
  for (let [pattern, kind] of patterns) {
    let match = file.match(pattern)
    if (!match) continue
    before = match[1]
    if (kind === 'se') {
      season = Number(match[2])
      episode = Number(match[3])
    } else {
      episode = Number(match[2])
    }
    break
  }
  // A season from a folder: "Season 2", "S02", "Some Show S03 (1080p …)".
  if (season === null) {
    for (let folder of folders) {
      let found = folder.match(/\b(?:season[\s._-]*|S)(\d{1,2})\b/i)
      if (found) {
        season = Number(found[1])
        break
      }
    }
  }
  if (episode !== null && season === null) season = 1

  // The show: the file name before the episode code, else the nearest folder that names one.
  let terms = before ? searchTerms(before) : { query: '', year: null }
  if (!usable(terms.query)) {
    terms = { query: '', year: null }
    for (let folder of folders) {
      let found = searchTerms(spaced(folder))
      if (usable(found.query)) {
        terms = found
        break
      }
    }
  }
  return { show: terms.query, year: terms.year, season, episode }
}
