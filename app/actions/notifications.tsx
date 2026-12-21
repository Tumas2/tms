import type { Handle } from 'remix/component'
import { inList } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { safeReturnTo } from '../data/items.ts'
import { clearAll, markAllRead } from '../data/notifications.ts'
import type { NotificationsView } from '../data/notifications.ts'
import { libraryTypes, mediaItems, notifications } from '../data/tables.ts'
import type { LibraryType, Notification } from '../data/tables.ts'
import { addToUpNext } from '../data/up-next.ts'
import { routes } from '../routes.ts'
import { libraryTypeLabel } from '../ui/format.ts'
import { Icon } from '../ui/public/icons.tsx'
import { MenuCloser } from '../ui/public/menu-closer.tsx'

function ago(time: number, now: number): string {
  let minutes = Math.round((now - time) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  let hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  let days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

function itemIds(notification: Notification): string[] {
  try {
    return JSON.parse(notification.item_ids) as string[]
  } catch {
    return []
  }
}

// One notification: what happened, and an action.
function Entry(handle: Handle<{ notification: Notification; unread: boolean; now: number; here: string; hasUser: boolean }>) {
  return () => {
    let { notification: n, unread, now, here, hasUser } = handle.props
    let ids = itemIds(n)
    let first = ids[0]
    let more = n.count - 1
    let text =
      n.kind === 'new_episodes' ? (
        <span>
          <strong>
            {n.count} new {n.count === 1 ? 'episode' : 'episodes'}
          </strong>{' '}
          of {n.title}
        </span>
      ) : n.kind === 'ready' ? (
        <span>
          <strong>{n.title}</strong>
          {more > 0 ? ` and ${more} more are ready to watch` : ' is ready to watch'}
        </span>
      ) : n.kind === 'scan' ? (
        <span>
          A scan found{' '}
          <strong>
            {n.count} new {n.count === 1 ? 'file' : 'files'}
          </strong>{' '}
          in {libraryTypeLabel[n.library_type as LibraryType] ?? n.title}
        </span>
      ) : n.kind === 'warning' ? (
        <span>
          <strong>Heads up:</strong> {n.title}
        </span>
      ) : n.kind === 'failed' ? (
        <span>
          <strong>{n.title}</strong> couldn't be prepared
        </span>
      ) : (
        <span>
          Downloaded <strong>{n.title}</strong>
          {more > 0 && ` and ${more} more`}
        </span>
      )
    let action =
      n.kind === 'new_episodes' && hasUser ? (
        <form method="post" data-rmx-reset-scroll="false" action={routes.notifications.queue.href({ notificationId: n.id })} class="inline-form">
          <input type="hidden" name="return_to" value={here} />
          <button type="submit" class="notice-action">
            Add to queue
          </button>
        </form>
      ) : n.kind === 'new_episodes' && n.collection_id ? (
        <a href={routes.podcastPages.show.href({ podcastId: n.collection_id })} class="button notice-action">
          Open
        </a>
      ) : (n.kind === 'ready' || n.kind === 'downloaded') && first ? (
        <a href={`${routes.watch.show.href({ itemId: first })}?play=1`} class="button notice-action">
          Play
        </a>
      ) : n.kind === 'scan' && libraryTypes.includes(n.library_type as LibraryType) ? (
        <a href={`${routes.manage.review.index.href()}?type=${n.library_type}`} class="button notice-action">
          Review
        </a>
      ) : n.kind === 'warning' && n.link ? (
        <a href={n.link} class="button notice-action">
          Open
        </a>
      ) : n.kind === 'failed' && first ? (
        <a href={routes.items.show.href({ itemId: first })} class="button notice-action">
          See why
        </a>
      ) : null
    return (
      <div class={unread ? 'notice-row unread' : 'notice-row'}>
        <span class="notice-dot" role={unread ? 'img' : undefined} aria-label={unread ? 'Unread' : undefined} />
        <span class="notice-text">
          {text}
          <span class="notice-meta">
            {action}
            <span class="muted">{ago(n.created_at, now)}</span>
          </span>
        </span>
      </div>
    )
  }
}

// The bell in the top bar and its panel. A fold-out, so it works without JavaScript.
export function Bell(handle: Handle<{ view: NotificationsView | null; here: string; hasUser: boolean }>) {
  return () => {
    let { view, here, hasUser } = handle.props
    let list = view?.list ?? []
    let unread = view?.unread ?? 0
    let now = Date.now()
    let startOfDay = new Date(now).setHours(0, 0, 0, 0)
    let today = list.filter((n) => n.created_at >= startOfDay)
    let earlier = list.filter((n) => n.created_at < startOfDay)
    let entry = (n: Notification) => (
      <Entry key={n.id} notification={n} unread={n.created_at > (view?.readAt ?? Infinity)} now={now} here={here} hasUser={hasUser} />
    )
    return (
      <details class="bell">
        <summary class="button icon-button" aria-label={unread > 0 ? `Notifications, ${unread} new` : 'Notifications'}>
          <Icon name="bell" size={20} />
          {unread > 0 && <span class="bell-dot" />}
        </summary>
        <section class="bell-panel" aria-label="Notifications">
          <div class="queue-panel-head">
            <h2>Notifications</h2>
            <span class="bell-actions">
              {hasUser && unread > 0 && (
                <form method="post" data-rmx-reset-scroll="false" action={routes.notifications.read.href()} class="inline-form">
                  <input type="hidden" name="return_to" value={here} />
                  <button type="submit" class="link-button">
                    Mark all as read
                  </button>
                </form>
              )}
              {hasUser && list.length > 0 && (
                <form method="post" data-rmx-reset-scroll="false" action={routes.notifications.clear.href()} class="inline-form">
                  <input type="hidden" name="return_to" value={here} />
                  <button type="submit" class="link-button">
                    Clear
                  </button>
                </form>
              )}
            </span>
          </div>
          {list.length === 0 && <p class="muted">Nothing here. New episodes, finished conversions, scans and warnings show up here.</p>}
          {today.length > 0 && <span class="eyebrow">Today</span>}
          {today.map(entry)}
          {earlier.length > 0 && <span class="eyebrow">Earlier</span>}
          {earlier.map(entry)}
        </section>
        <MenuCloser />
      </details>
    )
  }
}

export default createController(routes.notifications, {
  actions: {
    async read(context) {
      if (context.user) await markAllRead(context.db, context.user)
      return redirect(safeReturnTo(context.formData.get('return_to'), routes.home.href()), 303)
    },
    async clear(context) {
      if (context.user) await clearAll(context.db, context.user)
      return redirect(safeReturnTo(context.formData.get('return_to'), routes.home.href()), 303)
    },
    // Adds a notification's new episodes to the user's Up next (oldest first).
    async queue(context) {
      let notification = await context.db.find(notifications, context.params.notificationId)
      if (context.user && notification) {
        let ids = itemIds(notification)
        let existing = ids.length ? await context.db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }) : []
        for (let id of ids.reverse()) if (existing.some((item) => item.id === id)) await addToUpNext(context.db, context.user.id, id)
      }
      return redirect(safeReturnTo(context.formData.get('return_to'), routes.home.href()), 303)
    },
  },
})
