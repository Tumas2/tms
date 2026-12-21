import { XMLParser } from 'fast-xml-parser'

export interface FeedEpisode {
  guid: string
  title: string
  description: string | null
  // ISO date, or null when the feed has none.
  date: string | null
  audioUrl: string
  duration: number | null
  season: number | null
  episode: number | null
}

export interface Feed {
  title: string
  description: string | null
  author: string | null
  image: string | null
  link: string | null
  episodes: FeedEpisode[]
}

export class FeedError extends Error {}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  isArray: (name) => name === 'item',
  // Feeds are external input: don't expand entity tricks beyond the basics.
  processEntities: true,
  htmlEntities: true,
})

// Downloads and reads a podcast's RSS feed.
export async function fetchFeed(url: string): Promise<Feed> {
  let response: Response
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': 'TMS podcast reader', Accept: 'application/rss+xml, application/xml, text/xml, */*' },
      signal: AbortSignal.timeout(30_000),
      redirect: 'follow',
    })
  } catch (error) {
    throw new FeedError(`Couldn't reach the feed (${(error as Error).message}).`)
  }
  if (!response.ok) throw new FeedError(`The feed answered with an error (${response.status}).`)
  let text = await response.text()
  if (text.length > 50 * 1024 * 1024) throw new FeedError('The feed is too large.')
  return parseFeed(text)
}

export function parseFeed(xml: string): Feed {
  let data: any
  try {
    data = parser.parse(xml)
  } catch {
    throw new FeedError("That isn't a podcast feed (the XML couldn't be read).")
  }
  let channel = data?.rss?.channel
  if (!channel) throw new FeedError("That isn't a podcast feed (no RSS channel found).")

  let episodes: FeedEpisode[] = []
  for (let item of channel.item ?? []) {
    let audioUrl = attr(item.enclosure, 'url')
    if (!audioUrl) continue
    let guid = text(item.guid) || audioUrl
    let date = text(item.pubDate) ? new Date(text(item.pubDate)) : null
    episodes.push({
      guid,
      title: text(item.title) || text(item['itunes:title']) || 'Untitled episode',
      description: htmlToText(text(item['content:encoded']) || text(item.description) || text(item['itunes:summary'])),
      date: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
      audioUrl,
      duration: parseDuration(text(item['itunes:duration'])),
      season: wholeNumber(text(item['itunes:season'])),
      episode: wholeNumber(text(item['itunes:episode'])),
    })
  }

  return {
    title: text(channel.title) || 'Untitled podcast',
    description: htmlToText(text(channel.description) || text(channel['itunes:summary'])),
    author: text(channel['itunes:author']) || null,
    image: attr(channel['itunes:image'], 'href') || text(channel.image?.url) || null,
    link: typeof channel.link === 'string' ? channel.link : null,
    episodes,
  }
}

function text(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return text(value[0])
  if (typeof value === 'object') return text((value as Record<string, unknown>)['#text'])
  return String(value).trim()
}

function attr(value: unknown, name: string): string {
  if (Array.isArray(value)) return attr(value[0], name)
  if (value && typeof value === 'object') return String((value as Record<string, unknown>)[`@_${name}`] ?? '').trim()
  return ''
}

function wholeNumber(value: string): number | null {
  let n = Number(value)
  return value && Number.isInteger(n) && n >= 0 ? n : null
}

// "1:02:03", "62:03" or "3723".
export function parseDuration(value: string): number | null {
  if (!value) return null
  let parts = value.split(':').map(Number)
  if (parts.some((part) => !Number.isFinite(part))) return null
  let seconds = parts.reduce((sum, part) => sum * 60 + part, 0)
  return seconds > 0 ? seconds : null
}

// Show notes are HTML; the app shows them as plain text.
export function htmlToText(html: string): string | null {
  if (!html) return null
  let result = html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h\d)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return result || null
}
