// The podcast pages (one podcast, latest episodes), shared by the server and the app's offline
// pages (no server-only imports).
import type { Handle } from 'remix/component'
import type { Database } from 'remix/data-table'
import { createAction } from 'remix/router'

import { sections } from '../../data/browse.ts'
import { loadEpisodes, loadLatestEpisodes, markPodcastSeen } from '../../data/podcast-data.ts'
import type { EpisodeRow, LatestEpisodeRow } from '../../data/podcast-data.ts'
import { collections, podcasts } from '../../data/tables.ts'
import type { Collection, Podcast } from '../../data/tables.ts'
import { routes } from '../../routes.ts'
import { Cover, MoreMenu } from '../../ui/cards.tsx'
import { feedHost } from '../../ui/format.ts'
import { Document } from '../document.tsx'
import { KeepSwitch } from '../../ui/public/downloads.tsx'
import { EpisodeItem } from './episode-row.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'

export const podcastsCrumb = sections.podcasts

// --- One podcast ---

interface ShowProps {
  collection: Collection
  podcast: Podcast
  episodes: EpisodeRow[]
  // Episodes added after this time (and not started) are marked New.
  newAfter: number | null
  userId: string | null
  message?: string
}

function ShowPage(handle: Handle<ShowProps>) {
  return () => {
    let { collection, podcast, episodes, newAfter, userId, message } = handle.props
    let hasUser = userId !== null
    let here = routes.podcastPages.show.href({ podcastId: collection.id })
    let facts = [
      podcast.author,
      `${episodes.length} ${episodes.length === 1 ? 'episode' : 'episodes'}`,
      podcast.checked_at && `checked ${new Date(podcast.checked_at).toLocaleString('sv-SE')}`,
    ].filter(Boolean)
    return (
      <Document title={collection.title} nav="podcasts" crumbs={[podcastsCrumb, { label: collection.title }]} live={['downloads']}>
        <section class="hero">
          <Cover title={collection.title} shape="square" imageUrl={podcast.image_url} />
          <div class="hero-text">
            <span class="eyebrow">Podcast</span>
            <h1>{collection.title}</h1>
            <p class="muted">{facts.join(' · ')}</p>
            {collection.description && (
              <details>
                <summary>About</summary>
                <p class="description">{collection.description}</p>
              </details>
            )}
            {message && <p class="notice">{message}</p>}
            <div class="actions">
              <form
                method="post"
                data-rmx-reset-scroll="false"
                data-rmx-key={String(podcast.auto_download)}
                action={routes.podcastPages.settings.href({ podcastId: collection.id })}
                class="inline-form"
              >
                <label class="switch">
                  <input type="checkbox" name="auto_download" value="yes" checked={podcast.auto_download} />
                  Download new episodes to the server
                </label>
                <button type="submit" class="quiet">
                  Save
                </button>
              </form>
              <KeepSwitch
                list={`podcast:${collection.id}`}
                userId={userId}
                label="Keep new episodes on this {device}"
                hint="New episodes from the last two weeks download by themselves at home; ones you've listened to leave a day later."
              />
              <form method="post" data-rmx-reset-scroll="false" action={routes.podcastPages.refresh.href({ podcastId: collection.id })} class="inline-form">
                <SubmitButton label="Check for new episodes" pending="Checking…" class="quiet" />
              </form>
              <MoreMenu label="More: hide or remove podcast">
                <form method="post" action={routes.podcastPages.hide.href({ podcastId: collection.id })}>
                  <input type="hidden" name="hidden" value={podcast.hidden_at ? 'no' : 'yes'} />
                  <input type="hidden" name="return_to" value={routes.podcastPages.show.href({ podcastId: collection.id })} />
                  <button type="submit">{podcast.hidden_at ? 'Show podcast again' : 'Hide podcast'}</button>
                </form>
                <a href={routes.podcastPages.manage.href()}>Manage podcasts</a>
                <a href={routes.podcastPages.remove.index.href({ podcastId: collection.id })}>Remove podcast…</a>
              </MoreMenu>
            </div>
            <p class="muted" style="font-size: 14px">
              Checked for new episodes every 3 hours. Feed: {feedHost(podcast.feed_url)}. Removing the podcast deletes its episode list,
              progress and downloads.
            </p>
            {podcast.hidden_at && (
              <p class="notice">
                Hidden: not in Latest episodes or the podcast list, and new episodes aren't downloaded by themselves. Show it again from the ⋯ menu.
              </p>
            )}
            {podcast.check_error && <p class="error">Last check failed: {podcast.check_error}</p>}
          </div>
        </section>

        {!hasUser && (
          <p class="note">
            <a href={routes.users.index.href()}>Pick a user</a> to use Up next and keep track of what you've heard.
          </p>
        )}

        <div class="page-head">
          <h2 style="margin: 0">Episodes</h2>
          {hasUser && (
            <a href={routes.upNext.index.href()} class="button quiet">
              Up next
            </a>
          )}
        </div>
        <ol class="rows">
          {episodes.map((row) => (
            <EpisodeItem key={row.item.id} row={row} newAfter={newAfter} userId={userId} here={here} />
          ))}
        </ol>
      </Document>
    )
  }
}

export async function loadShow(db: Database, podcastId: string) {
  let collection = await db.find(collections, podcastId)
  let podcast = collection?.type === 'podcast' ? await db.find(podcasts, podcastId) : null
  return collection && podcast ? { collection, podcast } : null
}

const PER_PAGE = 20

function LatestPage(
  handle: Handle<{ rows: LatestEpisodeRow[]; page: number; pages: number; userId: string | null; showListened: boolean; hidden: number; marked: string | null }>,
) {
  return () => {
    let { rows, page, pages, userId, showListened, hidden, marked } = handle.props
    let pageHref = (n: number, listened = showListened) => {
      let params = new URLSearchParams()
      if (n > 1) params.set('page', String(n))
      if (listened) params.set('listened', '1')
      let text = params.toString()
      return `${routes.podcastPages.latest.href()}${text ? `?${text}` : ''}`
    }
    let here = pageHref(page)
    return (
      <Document title="Latest episodes" nav="podcasts" crumbs={[podcastsCrumb, { label: 'Latest episodes' }]} live={['downloads']}>
        <div class="page-head">
          <div>
            <h1>Latest episodes</h1>
            <p>From all your podcasts, newest first.</p>
          </div>
          {userId && (showListened || hidden > 0) && (
            <div class="actions">
              <a href={pageHref(1, !showListened)} class="button quiet">
                {showListened ? 'Hide listened' : `Show listened (${hidden})`}
              </a>
            </div>
          )}
        </div>
        {rows.length === 0 ? (
          <p>{page > 1 ? 'No episodes on this page.' : 'No episodes yet.'}</p>
        ) : (
          <ol class="rows">
            {rows.map((row) => (
              <EpisodeItem
                key={row.item.id}
                row={row}
                newAfter={row.newAfter}
                userId={userId}
                here={here}
                podcast={{ id: row.podcast.id, title: row.podcast.title, imageUrl: row.imageUrl }}
                marked={!showListened && row.item.id === marked}
              />
            ))}
          </ol>
        )}
        {pages > 1 && (
          <nav aria-label="Pages" class="pager">
            {page > 1 ? (
              <a href={pageHref(page - 1)} class="button">
                ← Newer
              </a>
            ) : (
              <span />
            )}
            <span class="muted">
              Page {page} of {pages}
            </span>
            {page < pages ? (
              <a href={pageHref(page + 1)} class="button">
                Older →
              </a>
            ) : (
              <span />
            )}
          </nav>
        )}
      </Document>
    )
  }
}

export const latestPage = createAction(routes.podcastPages.latest, async (context) => {
  let page = Math.max(1, Math.floor(Number(context.url.searchParams.get('page')) || 1))
  let showListened = context.url.searchParams.get('listened') === '1'
  let marked = context.url.searchParams.get('marked')
  let { rows, total, hidden } = await loadLatestEpisodes(context.db, context.user, (page - 1) * PER_PAGE, PER_PAGE, { hideListened: !showListened, keep: marked })
  let pages = Math.max(1, Math.ceil(total / PER_PAGE))
  return context.render(
    <LatestPage rows={rows} page={page} pages={pages} userId={context.user?.id ?? null} showListened={showListened} hidden={hidden} marked={marked} />,
  )
})

export const podcastPage = createAction(routes.podcastPages.show, async (context) => {
  let found = await loadShow(context.db, context.params.podcastId)
  if (!found) return new Response('Podcast not found', { status: 404 })
  let episodes = await loadEpisodes(context.db, found.collection.id, context.user)
  let message = context.url.searchParams.get('message') ?? undefined
  // Mark what's new for this visit, then remember the visit for the next one.
  let newAfter = context.user ? await markPodcastSeen(context.db, context.user, found.collection) : null
  return context.render(
    <ShowPage {...found} episodes={episodes} newAfter={newAfter} userId={context.user?.id ?? null} message={message} />,
  )
})
