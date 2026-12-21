import { gt, lt } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { notificationRead, notifications } from './tables.ts'
import type { Notification, NotificationKind, User } from './tables.ts'
import { ulid } from './ulid.ts'

// Several events of the same kind within this time become one notification ("… and 11 more").
const MERGE_WITHIN = 30 * 60_000
// Older notifications are deleted.
const KEEP_FOR = 30 * 24 * 60 * 60_000

interface NewNotification {
  kind: NotificationKind
  title: string
  itemIds?: string[]
  count?: number
  collectionId?: string | null
  libraryType?: string | null
  // Warnings: the page where it's fixed.
  link?: string | null
}

// Records something that happened in the background. Never throws: a notification is never worth
// failing the work it's about.
export async function notify(db: Database, event: NewNotification) {
  try {
    let now = Date.now()
    await db.deleteMany(notifications, { where: lt(notifications.created_at, now - KEEP_FOR) })
    let count = event.count ?? event.itemIds?.length ?? 1
    let itemIds = event.itemIds ?? []
    let mergeable = event.kind === 'ready' || event.kind === 'downloaded' || event.kind === 'new_episodes'
    if (mergeable) {
      let latest = await db.findOne(notifications, { where: { kind: event.kind }, orderBy: ['created_at', 'desc'] })
      let same = latest && now - latest.created_at < MERGE_WITHIN && (event.kind !== 'new_episodes' || latest.collection_id === event.collectionId)
      if (latest && same) {
        let ids = [...new Set([...JSON.parse(latest.item_ids), ...itemIds])]
        await db.update(notifications, latest.id, { created_at: now, count: latest.count + count, item_ids: JSON.stringify(ids) })
        return
      }
    }
    await db.create(notifications, {
      id: ulid(),
      kind: event.kind,
      created_at: now,
      title: event.title,
      count,
      item_ids: JSON.stringify(itemIds),
      collection_id: event.collectionId ?? null,
      library_type: event.libraryType ?? null,
      link: event.link ?? null,
    })
  } catch (error) {
    console.error('Could not save a notification:', error)
  }
}

export interface NotificationsView {
  list: Notification[]
  // Notifications after this time are unread for the active user.
  readAt: number
  unread: number
}

export async function loadNotifications(db: Database, user: User | null): Promise<NotificationsView> {
  let row = user ? await db.find(notificationRead, user.id) : null
  // What this user cleared stays hidden from their bell (still there for everyone else).
  let list = await db.findMany(notifications, { where: gt(notifications.created_at, row?.cleared_at ?? 0), orderBy: ['created_at', 'desc'], limit: 20 })
  // Without a user nothing counts as unread (there's no one to mark it read).
  let readAt = user ? (row?.read_at ?? 0) : Infinity
  return { list, readAt, unread: list.filter((n) => n.created_at > readAt).length }
}

export async function markAllRead(db: Database, user: User) {
  if (await db.find(notificationRead, user.id)) await db.update(notificationRead, user.id, { read_at: Date.now() })
  else await db.create(notificationRead, { user_id: user.id, read_at: Date.now(), cleared_at: 0 })
}

// Empties the user's bell: everything so far is read and hidden. Only for them; nothing is deleted.
export async function clearAll(db: Database, user: User) {
  let now = Date.now()
  if (await db.find(notificationRead, user.id)) await db.update(notificationRead, user.id, { read_at: now, cleared_at: now })
  else await db.create(notificationRead, { user_id: user.id, read_at: now, cleared_at: now })
}
