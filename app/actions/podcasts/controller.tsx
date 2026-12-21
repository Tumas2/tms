import type { Handle } from 'remix/component'
import { inList } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { collections, itemInCollection, mediaItems, podcastInfo, podcasts } from '../../data/tables.ts'
import type { Collection } from '../../data/tables.ts'
import { addPodcast, deleteDownload, FeedError, readOpml, refreshPodcast, searchPodcasts } from '../../media/podcasts.ts'
import type { SearchResult } from '../../media/podcasts.ts'
import { routes } from '../../routes.ts'
import { Cover } from '../../ui/cards.tsx'
import { Document } from '../document.tsx'
import { hideAction, managePage } from './manage.tsx'
import { latestPage, loadShow, podcastPage, podcastsCrumb } from './page.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'

// --- Add a podcast: search, feed link or OPML file ---

interface AddProps {
  query: string
  results: SearchResult[] | null
  error?: string
  feedUrl?: string
  imported?: { added: number; skipped: string[]; failed: string[] }
}

function AddPage(handle: Handle<AddProps>) {
  return () => {
    let { query, results, error, feedUrl, imported } = handle.props
    return (
      <Document title="Add a podcast" nav="podcasts" crumbs={[podcastsCrumb, { label: 'Add a podcast' }]}>
        <h1>Add a podcast</h1>
        {error && <p class="error">{error}</p>}
        {imported && (
          <div>
            <p>
              <strong>Added {imported.added} {imported.added === 1 ? 'podcast' : 'podcasts'}.</strong>{' '}
              <a href={routes.podcasts.href()}>Go to Podcasts</a>
            </p>
            {imported.skipped.length > 0 && <p class="muted">Already added: {imported.skipped.join(', ')}</p>}
            {imported.failed.length > 0 && (
              <ul class="error">
                {imported.failed.map((line) => (
                  <li>{line}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <section class="form-card">
        <h2>Search by name</h2>
        <form method="get" action={routes.podcastPages.add.index.href()} class="inline-form">
          <input name="q" size={40} defaultValue={query} aria-label="Podcast name" placeholder="Podcast name" />
          <button type="submit" class="primary">
            Search
          </button>
        </form>
        {results && results.length === 0 && <p>Nothing found.</p>}
        {results && results.length > 0 && (
          <ul class="rows" style="margin-top: 16px">
              {results.map((result) => (
                <li class="row" style="background: var(--raised)">
                  <span class="row-thumb">
                    <Cover title={result.title} shape="square" imageUrl={result.image} />
                  </span>
                  <span class="row-main">
                    <strong>{result.title}</strong>
                    <span class="muted">{result.author}</span>
                  </span>
                  <form method="post" action={routes.podcastPages.add.action.href()} class="inline-form">
                    <input type="hidden" name="feed_url" value={result.feedUrl} />
                    <button type="submit">Add</button>
                  </form>
                </li>
              ))}
          </ul>
        )}
        <p class="muted" style="margin: 12px 0 0">Search uses Apple's free podcast directory.</p>
        </section>

        <section class="form-card">
        <h2>Paste a feed link</h2>
        <form method="post" action={routes.podcastPages.add.action.href()} class="inline-form">
          <input name="feed_url" size={60} defaultValue={feedUrl ?? ''} placeholder="https://..." aria-label="Feed link" />
          <SubmitButton label="Add" pending="Adding…" />
        </form>
        </section>

        <section class="form-card">
        <h2>Import from Pocket Casts</h2>
        <p class="muted">In Pocket Casts: Profile › Settings › Import & export › Export podcasts. Then pick the .opml file here.</p>
        <form method="post" action={routes.podcastPages.importOpml.href()} enctype="multipart/form-data">
          <span class="inline-form">
            <input type="file" name="file" accept=".opml,.xml,text/xml" required />
            <SubmitButton label="Import" pending="Importing… (this can take a minute)" />
          </span>
        </form>
        </section>
      </Document>
    )
  }
}

export const addPodcastController = createController(routes.podcastPages.add, {
  actions: {
    async index(context) {
      let query = (context.url.searchParams.get('q') ?? '').trim()
      if (!query) return context.render(<AddPage query="" results={null} />)
      try {
        return context.render(<AddPage query={query} results={await searchPodcasts(query)} />)
      } catch (error) {
        return context.render(<AddPage query={query} results={null} error={(error as Error).message} />)
      }
    },
    async action(context) {
      let feedUrl = String(context.formData.get('feed_url') ?? '')
      try {
        let id = await addPodcast(context.db, feedUrl)
        return redirect(routes.podcastPages.show.href({ podcastId: id }), 303)
      } catch (error) {
        if (!(error instanceof FeedError)) throw error
        return context.render(<AddPage query="" results={null} error={error.message} feedUrl={feedUrl} />, { status: 400 })
      }
    },
  },
})

// --- Latest episodes of all podcasts ---

export default createController(routes.podcastPages, {
  actions: {
    latest: latestPage,
    manage: managePage,
    hide: hideAction,
    // Adds every feed in an OPML file. Feeds already added are skipped.
    async importOpml(context) {
      let file = context.formData.get('file')
      if (!(file instanceof File) || file.size === 0) {
        return context.render(<AddPage query="" results={null} error="Choose an .opml file." />, { status: 400 })
      }
      let feeds = readOpml(await file.text())
      if (feeds.length === 0) {
        return context.render(<AddPage query="" results={null} error="No podcasts found in that file." />, { status: 400 })
      }
      let imported = { added: 0, skipped: [] as string[], failed: [] as string[] }
      let seen = new Set((await context.db.findMany(podcasts)).map((podcast) => podcast.feed_url))
      let queue: typeof feeds = []
      for (let feed of feeds) {
        if (seen.has(feed.url)) imported.skipped.push(feed.title)
        else {
          seen.add(feed.url)
          queue.push(feed)
        }
      }
      // A few feeds at a time.
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          for (let feed = queue.shift(); feed; feed = queue.shift()) {
            try {
              await addPodcast(context.db, feed.url)
              imported.added++
            } catch (error) {
              if (error instanceof FeedError && error.message.includes('already')) imported.skipped.push(feed.title)
              else imported.failed.push(`${feed.title}: ${(error as Error).message}`)
            }
          }
        }),
      )
      return context.render(<AddPage query="" results={null} imported={imported} />)
    },

    show: podcastPage,

    async settings(context) {
      let found = await loadShow(context.db, context.params.podcastId)
      if (!found) return new Response('Podcast not found', { status: 404 })
      await context.db.update(podcasts, found.podcast.collection_id, { auto_download: context.formData.get('auto_download') === 'yes' })
      return redirect(routes.podcastPages.show.href({ podcastId: found.collection.id }), 303)
    },

    async refresh(context) {
      let found = await loadShow(context.db, context.params.podcastId)
      if (!found) return new Response('Podcast not found', { status: 404 })
      let message: string
      try {
        let added = await refreshPodcast(context.db, found.podcast)
        message = added === 0 ? 'No new episodes.' : `${added} new ${added === 1 ? 'episode' : 'episodes'}.`
      } catch (error) {
        message = `Check failed: ${(error as Error).message}`
      }
      let href = routes.podcastPages.show.href({ podcastId: found.collection.id })
      return redirect(`${href}?message=${encodeURIComponent(message)}`, 303)
    },
  },
})

// --- Remove a podcast: asks first ---

function RemovePodcastPage(handle: Handle<{ collection: Collection; episodes: number; downloads: number }>) {
  return () => {
    let { collection, episodes, downloads } = handle.props
    let showHref = routes.podcastPages.show.href({ podcastId: collection.id })
    return (
      <Document
        title={`Remove ${collection.title}`}
        nav="podcasts"
        crumbs={[podcastsCrumb, { label: collection.title, href: showHref }, { label: 'Remove' }]}
      >
        <section class="dialog" aria-labelledby="remove-title">
          <h1 id="remove-title">Remove "{collection.title}"?</h1>
          <p>
            This removes the podcast's episode list ({episodes} {episodes === 1 ? 'episode' : 'episodes'}), listening progress for every
            user and its episodes in everyone's Up next
            {downloads > 0 && (
              <span>
                , and deletes {downloads} downloaded {downloads === 1 ? 'episode' : 'episodes'} from the server
              </span>
            )}
            .
          </p>
          <p class="muted">You can add the podcast again later; its episodes are fetched from the feed again, but progress is gone.</p>
          <form method="post" action={routes.podcastPages.remove.action.href({ podcastId: collection.id })} class="actions" style="justify-content: flex-end">
            <a href={showHref} class="button quiet big">
              Keep it
            </a>
            <SubmitButton label="Remove podcast" pending="Removing…" class="primary big" />
          </form>
        </section>
      </Document>
    )
  }
}

export const removePodcastController = createController(routes.podcastPages.remove, {
  actions: {
    async index(context) {
      let found = await loadShow(context.db, context.params.podcastId)
      if (!found) return new Response('Podcast not found', { status: 404 })
      let links = await context.db.findMany(itemInCollection, { where: { collection_id: found.collection.id } })
      let ids = links.map((link) => link.item_id)
      let downloads = ids.length
        ? await context.db.query(podcastInfo).where(inList(podcastInfo.item_id, ids)).where({ download_status: 'done' }).count()
        : 0
      return context.render(<RemovePodcastPage collection={found.collection} episodes={ids.length} downloads={downloads} />)
    },

    // Removes the podcast with its episodes, progress and downloads.
    async action(context) {
      let found = await loadShow(context.db, context.params.podcastId)
      if (!found) return new Response('Podcast not found', { status: 404 })
      let links = await context.db.findMany(itemInCollection, { where: { collection_id: found.collection.id } })
      for (let link of links) await deleteDownload(context.db, link.item_id)
      await context.db.transaction(async (tx) => {
        for (let link of links) await tx.delete(mediaItems, link.item_id)
        await tx.delete(collections, found.collection.id)
      })
      return redirect(routes.podcasts.href(), 303)
    },
  },
})
