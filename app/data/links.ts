import type { Database } from 'remix/data-table'

import { collectionLinks } from './tables.ts'
import type { CollectionLink } from './tables.ts'
import { ulid } from './ulid.ts'

// Links on a collection, such as a YouTube channel's page, Patreon or website.

export interface LinkInput {
  label: string
  url: string
}

export async function listLinks(db: Database, collectionId: string): Promise<CollectionLink[]> {
  return db.findMany(collectionLinks, { where: { collection_id: collectionId }, orderBy: ['position', 'asc'] })
}

// Replaces all of the collection's links with these, in this order.
export async function saveLinks(db: Database, collectionId: string, links: LinkInput[]) {
  await db.transaction(async (tx) => {
    await tx.deleteMany(collectionLinks, { where: { collection_id: collectionId } })
    let now = Date.now()
    for (let [position, link] of links.entries()) {
      await tx.create(collectionLinks, { id: ulid(), collection_id: collectionId, position, label: link.label || null, url: link.url, created_at: now })
    }
  })
}

// A web address as typed ("youtube.com/@name" works too), or null when it isn't one.
export function parseLinkUrl(text: string): string | null {
  let trimmed = text.trim()
  if (!trimmed) return null
  let withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    let url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname.includes('.')) return null
    return url.href
  } catch {
    return null
  }
}

const KNOWN_SITES: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'],
  [/(^|\.)patreon\.com$/, 'Patreon'],
  [/(^|\.)twitch\.tv$/, 'Twitch'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(twitter\.com|x\.com)$/, 'X'],
  [/(^|\.)bsky\.app$/, 'Bluesky'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)nebula\.(tv|app)$/, 'Nebula'],
  [/(^|\.)discord\.(gg|com)$/, 'Discord'],
  [/(^|\.)reddit\.com$/, 'Reddit'],
]

// The text for a link: its own label, the site's name for well-known sites, or the address's domain.
export function linkLabel(link: { label: string | null; url: string }): string {
  if (link.label) return link.label
  let host: string
  try {
    host = new URL(link.url).hostname.replace(/^www\./, '')
  } catch {
    return link.url
  }
  return KNOWN_SITES.find(([pattern]) => pattern.test(host))?.[1] ?? host
}
