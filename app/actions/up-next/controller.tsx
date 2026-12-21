import type { Handle } from 'remix/component'
import { inList } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { loadWatched } from '../../data/browse.ts'
import type { Watched } from '../../data/browse.ts'
import { safeReturnTo } from '../../data/items.ts'
import { podcastOfEpisode } from '../../data/podcast-data.ts'
import { mediaItems } from '../../data/tables.ts'
import type { Collection, MediaItem } from '../../data/tables.ts'
import { addToUpNext, clearUpNext, loadUpNext, moveInUpNext, removeFromUpNext, startInUpNext, reorderUpNext } from '../../data/up-next.ts'
import { loadQueueEntries } from '../../data/queue-entries.ts'
import { routes } from '../../routes.ts'
import { watchedLabel } from '../../ui/format.ts'
import { DragHandle } from '../../ui/cards.tsx'
import { KeepSwitch, PhoneBadge } from '../../ui/public/downloads.tsx'
import { DragList } from '../../ui/public/drag-list.tsx'
import { PlayHere } from '../../ui/public/player-ui.tsx'
import { Document } from '../document.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'

interface Row {
  item: MediaItem
  podcast: Collection | null
  watched: Watched | undefined
}

function UpNextPage(handle: Handle<{ rows: Row[]; userId: string | null }>) {
  return () => {
    let { rows, userId } = handle.props
    let here = routes.upNext.index.href()
    let button = (href: string, label: string, extra?: [string, string]) => (
      <form method="post" data-rmx-reset-scroll="false" action={href} class="inline-form">
        <input type="hidden" name="return_to" value={here} />
        {extra && <input type="hidden" name={extra[0]} value={extra[1]} />}
        <button type="submit" class="quiet">
          {label}
        </button>
      </form>
    )
    return (
      <Document title="Up next" nav="podcasts" crumbs={[{ label: 'Podcasts', href: routes.podcasts.href() }, { label: 'Up next' }]}>
        <div class="page-head">
          <div>
            <h1>Up next</h1>
            <p>Your queue, the same on every device. When an episode ends, the next one starts and the finished one leaves the list.</p>
            <KeepSwitch
              list="upnext"
              userId={userId}
              label="Keep its podcast episodes on this {device}"
              hint="Podcast episodes you add to Up next download by themselves at home; finished ones leave a day later."
            />
          </div>
          {rows.length > 0 && (
            <div class="actions">
              <a href={`${routes.upNext.clear.index.href()}?return_to=${encodeURIComponent(routes.upNext.index.href())}`} class="button quiet big">
                Clear queue
              </a>
            <PlayHere
              itemId={rows[0].item.id}
              href={routes.watch.show.href({ itemId: rows[0].item.id })}
              title={rows[0].item.title}
              text="Play from the top"
              class="button primary big"
              size={16}
            />
            </div>
          )}
        </div>
        {rows.length === 0 ? (
          <p>
            Nothing queued. Add episodes from a podcast's page in <a href={routes.podcasts.href()}>Podcasts</a>.
          </p>
        ) : (
          <ol class="rows">
            {rows.map((row, i) => (
              <li key={row.item.id} class="row" data-id={row.item.id}>
                <DragHandle />
                <span class="row-num">{i + 1}</span>
                <span class="row-main">
                  <strong>{row.item.title}</strong>
                  <span class="muted">
                    {row.podcast && <a href={routes.podcastPages.show.href({ podcastId: row.podcast.id })}>{row.podcast.title}</a>}
                    {row.podcast && watchedLabel(row.watched) && ' · '}
                    {watchedLabel(row.watched)}
                    <PhoneBadge itemId={row.item.id} separator={Boolean(row.podcast || watchedLabel(row.watched))} />
                  </span>
                </span>
                <span class="row-side">
                  {i > 0 && button(routes.upNext.move.href({ itemId: row.item.id }), 'Up', ['by', '-1'])}
                  {i < rows.length - 1 && button(routes.upNext.move.href({ itemId: row.item.id }), 'Down', ['by', '1'])}
                  {i > 0 && button(routes.upNext.move.href({ itemId: row.item.id }), 'To top', ['by', 'top'])}
                  {button(routes.upNext.remove.href({ itemId: row.item.id }), 'Remove')}
                  <PlayHere itemId={row.item.id} href={routes.watch.show.href({ itemId: row.item.id })} title={row.item.title} />
                </span>
              </li>
            ))}
          </ol>
        )}
        {rows.length > 1 && <DragList saveUrl={routes.upNext.reorder.href()} />}
      </Document>
    )
  }
}

export default createController(routes.upNext, {
  actions: {
    async index(context) {
      if (!context.user) return redirect(routes.users.index.href(), 303)
      let ids = await loadUpNext(context.db, context.user.id)
      let items = ids.length ? await context.db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }) : []
      let watched = await loadWatched(context.db, context.user, ids)
      let rows: Row[] = []
      for (let id of ids) {
        let item = items.find((i) => i.id === id)
        if (item) rows.push({ item, podcast: await podcastOfEpisode(context.db, id), watched: watched.get(id) })
      }
      return context.render(<UpNextPage rows={rows} userId={context.user?.id ?? null} />)
    },
    async add(context) {
      if (context.user && (await context.db.find(mediaItems, context.params.itemId))) {
        await addToUpNext(context.db, context.user.id, context.params.itemId)
      }
      return redirect(safeReturnTo(context.formData.get('return_to'), routes.upNext.index.href()), 303)
    },
    async remove(context) {
      if (context.user) await removeFromUpNext(context.db, context.user.id, context.params.itemId)
      return redirect(safeReturnTo(context.formData.get('return_to'), routes.upNext.index.href()), 303)
    },
    async list(context) {
      if (!context.user) return Response.json([], { headers: { 'Cache-Control': 'no-store' } })
      return Response.json(await loadQueueEntries(context.db, context.user), { headers: { 'Cache-Control': 'no-store' } })
    },
    // Body: previous = what was playing before (optional). Answers with the updated queue.
    async play(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let item = await context.db.find(mediaItems, context.params.itemId)
      if (item?.type !== 'podcast') return new Response('Not a podcast episode', { status: 400 })
      let previous = String(context.formData.get('previous') ?? '') || null
      await startInUpNext(context.db, context.user.id, item.id, previous)
      return Response.json(await loadQueueEntries(context.db, context.user), { headers: { 'Cache-Control': 'no-store' } })
    },
    async reorder(context) {
      if (!context.user) return new Response('No user picked', { status: 400 })
      let order = context.formData.getAll('ids').map(String)
      let ok = await reorderUpNext(context.db, context.user.id, order)
      return new Response(null, { status: ok ? 204 : 409 })
    },
    async move(context) {
      let by = String(context.formData.get('by') ?? '')
      if (context.user) await moveInUpNext(context.db, context.user.id, context.params.itemId, by === 'top' ? -Infinity : Number(by) || 0)
      return redirect(safeReturnTo(context.formData.get('return_to'), routes.upNext.index.href()), 303)
    },
  },
})

// --- Clear the queue: asks first ---

function ClearQueuePage(handle: Handle<{ count: number; returnTo: string }>) {
  return () => {
    let { count, returnTo } = handle.props
    return (
      <Document title="Clear your queue" nav="podcasts" crumbs={[{ label: 'Podcasts', href: routes.podcasts.href() }, { label: 'Clear your queue' }]}>
        <section class="dialog" aria-labelledby="clear-title">
          <h1 id="clear-title">Clear your queue?</h1>
          {count === 0 ? (
            <p>Your queue is already empty.</p>
          ) : (
            <p>
              This takes {count === 1 ? 'the 1 episode' : `all ${count} episodes`} out of your Up next. Nothing else is deleted: episodes,
              where you are in them and downloads stay.
            </p>
          )}
          <form method="post" action={routes.upNext.clear.action.href()} class="actions" style="justify-content: flex-end">
            <input type="hidden" name="return_to" value={returnTo} />
            <a href={returnTo} class="button quiet big">
              {count === 0 ? 'Back' : 'Keep it'}
            </a>
            {count > 0 && <SubmitButton label="Clear queue" pending="Clearing…" class="primary big" />}
          </form>
        </section>
      </Document>
    )
  }
}

export const clearUpNextController = createController(routes.upNext.clear, {
  actions: {
    async index(context) {
      if (!context.user) return redirect(routes.users.index.href(), 303)
      let count = (await loadUpNext(context.db, context.user.id)).length
      let returnTo = safeReturnTo(context.url.searchParams.get('return_to'), routes.podcasts.href())
      return context.render(<ClearQueuePage count={count} returnTo={returnTo} />)
    },
    async action(context) {
      if (context.user) await clearUpNext(context.db, context.user.id)
      return redirect(safeReturnTo(context.formData.get('return_to'), routes.podcasts.href()), 303)
    },
  },
})
