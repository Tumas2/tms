import type { Handle } from 'remix/component'
import { inList } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createAction } from 'remix/router'

import { safeReturnTo } from '../../data/items.ts'
import { formatDate, loadPodcastList } from '../../data/podcast-data.ts'
import type { PodcastRow } from '../../data/podcast-data.ts'
import { itemInCollection, mediaItems, podcasts, progress } from '../../data/tables.ts'
import { routes } from '../../routes.ts'
import { Cover } from '../../ui/cards.tsx'
import { Icon } from '../../ui/public/icons.tsx'
import { Document } from '../document.tsx'
import { podcastsCrumb } from './page.tsx'

// Manage podcasts: every podcast,
// with Hide / Show and Unsubscribe. Hidden ones keep everything and are still checked for new episodes, but leave
// Latest episodes and the podcast list, and don't download new episodes by themselves. For the whole household, like
// Unsubscribe; progress is each user's own.

interface ManageRow extends PodcastRow {
  // When this user last listened to any of its episodes.
  lastListened: number | null
  // Episodes that came out since it was hidden.
  newSinceHidden: number
}

function day(time: number): string {
  return new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export const managePage = createAction(routes.podcastPages.manage, async (context) => {
  let rows = await loadPodcastList(context.db)
  let ids = rows.map((row) => row.collection.id)
  let links = ids.length ? await context.db.findMany(itemInCollection, { where: inList(itemInCollection.collection_id, ids) }) : []
  let itemIds = links.map((link) => link.item_id)
  let [heard, items] = await Promise.all([
    context.user && itemIds.length ? context.db.findMany(progress, { where: inList(progress.item_id, itemIds) }) : Promise.resolve([]),
    rows.some((row) => row.podcast.hidden_at) && itemIds.length ? context.db.findMany(mediaItems, { where: inList(mediaItems.id, itemIds) }) : Promise.resolve([]),
  ])
  let mine = heard.filter((row) => row.user_id === context.user?.id)
  let podcastOf = new Map(links.map((link) => [link.item_id, link.collection_id]))
  let full: ManageRow[] = rows.map((row) => {
    let times = mine.filter((p) => podcastOf.get(p.item_id) === row.collection.id).map((p) => Number(p.updated_at))
    let hiddenAt = row.podcast.hidden_at
    return {
      ...row,
      lastListened: times.length ? Math.max(...times) : null,
      newSinceHidden: hiddenAt ? items.filter((item) => podcastOf.get(item.id) === row.collection.id && item.created_at > hiddenAt).length : 0,
    }
  })
  return context.render(<ManagePage rows={full} hasUser={Boolean(context.user)} />)
})

export const hideAction = createAction(routes.podcastPages.hide, async (context) => {
  let podcast = await context.db.find(podcasts, context.params.podcastId)
  if (podcast) await context.db.update(podcasts, podcast.collection_id, { hidden_at: context.formData.get('hidden') === 'yes' ? Date.now() : null })
  return redirect(safeReturnTo(context.formData.get('return_to'), routes.podcastPages.manage.href()), 303)
})

function ManagePage(handle: Handle<{ rows: ManageRow[]; hasUser: boolean }>) {
  return () => {
    let { rows, hasUser } = handle.props
    let shown = rows.filter((row) => !row.podcast.hidden_at)
    let hidden = rows.filter((row) => row.podcast.hidden_at)
    return (
      <Document title="Manage podcasts" nav="podcasts" crumbs={[podcastsCrumb, { label: 'Manage' }]}>
        <div class="page-head">
          <div>
            <h1>Manage podcasts</h1>
            <p>
              {shown.length} shown{hidden.length > 0 && ` · ${hidden.length} hidden`} · checked for new episodes every 3 hours
            </p>
          </div>
          <div class="actions">
            <a href={routes.podcastPages.add.index.href()} class="button primary">
              Add a podcast
            </a>
          </div>
        </div>
        {rows.length === 0 && <p>No podcasts yet.</p>}
        {shown.length > 0 && (
          <section aria-labelledby="shown-title">
            <h2 id="shown-title">Shown</h2>
            <ol class="rows">
              {shown.map((row) => (
                <PodcastManageRow key={row.collection.id} row={row} hasUser={hasUser} />
              ))}
            </ol>
          </section>
        )}
        {hidden.length > 0 && (
          <section aria-labelledby="hidden-title">
            <h2 id="hidden-title">Hidden</h2>
            <p class="muted">
              Not in Latest episodes or the podcast list. Still checked for new episodes; progress, Up next and downloads stay. New episodes aren't
              downloaded by themselves until it's shown again.
            </p>
            <ol class="rows">
              {hidden.map((row) => (
                <PodcastManageRow key={row.collection.id} row={row} hasUser={hasUser} />
              ))}
            </ol>
          </section>
        )}
        <p class="muted" style="font-size: 14px">
          Unsubscribing deletes the podcast's episode list, progress and downloads. Hiding keeps them.
        </p>
      </Document>
    )
  }
}

function PodcastManageRow(handle: Handle<{ row: ManageRow; hasUser: boolean; key?: string }>) {
  return () => {
    let { row, hasUser } = handle.props
    let isHidden = Boolean(row.podcast.hidden_at)
    let facts = isHidden
      ? [
          `${row.episodes} ${row.episodes === 1 ? 'episode' : 'episodes'}`,
          row.newSinceHidden > 0 && `${row.newSinceHidden} new since you hid it`,
          `hidden ${day(row.podcast.hidden_at!)}`,
        ]
      : [
          `${row.episodes} ${row.episodes === 1 ? 'episode' : 'episodes'}`,
          row.latest && `newest ${formatDate(row.latest)}`,
          hasUser && (row.lastListened ? `you last listened ${day(row.lastListened)}` : 'not listened yet'),
        ]
    return (
      <li class={isHidden ? 'row podcast-manage-row dim' : 'row podcast-manage-row'}>
        <span class="row-thumb">
          <Cover title={row.collection.title} shape="square" imageUrl={row.podcast.image_url} />
        </span>
        <span class="row-main">
          <a href={routes.podcastPages.show.href({ podcastId: row.collection.id })}>{row.collection.title}</a>
          <span class="muted">{facts.filter(Boolean).join(' · ')}</span>
          {Boolean(row.podcast.auto_download) && <span class={isHidden ? 'podcast-auto paused' : 'podcast-auto'}>{isHidden ? 'Auto-download paused' : 'Auto-download on'}</span>}
        </span>
        <span class="podcast-manage-actions">
          <form method="post" action={routes.podcastPages.hide.href({ podcastId: row.collection.id })} class="inline-form" data-rmx-reset-scroll="false">
            <input type="hidden" name="hidden" value={isHidden ? 'no' : 'yes'} />
            <input type="hidden" name="return_to" value={routes.podcastPages.manage.href()} />
            <button type="submit">
              <Icon name={isHidden ? 'eye' : 'eye-off'} size={16} />
              {isHidden ? 'Show' : 'Hide'}
            </button>
          </form>
          <a href={routes.podcastPages.remove.index.href({ podcastId: row.collection.id })} class="button quiet">
            Unsubscribe…
          </a>
        </span>
      </li>
    )
  }
}
