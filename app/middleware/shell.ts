import { createContextKey } from 'remix/router'
import type { Middleware } from 'remix/router'

import { db } from '../data/db.ts'
import { loadNotifications } from '../data/notifications.ts'
import type { NotificationsView } from '../data/notifications.ts'
import { mediaItems } from '../data/tables.ts'
import { userContext } from './user.ts'

// What the page shell shows on every page: the "N new" badge on Manage and the bell. Only for page loads.
export interface ShellCounts {
  newFiles: number
  notifications: NotificationsView
}

export const shellContext = createContextKey<ShellCounts | null>()

export function loadShellCounts(): Middleware<{ key: typeof shellContext; value: ShellCounts | null; property: 'shell' }> {
  return async (context, next) => {
    let page = context.request.method === 'GET' && (context.request.headers.get('Accept') ?? '').includes('text/html')
    let user = context.get(userContext) ?? null
    let counts = page
      ? { newFiles: await db.query(mediaItems).where({ reviewed: false }).count(), notifications: await loadNotifications(db, user) }
      : null
    context.set(shellContext, counts, { property: 'shell' })
    return next()
  }
}
