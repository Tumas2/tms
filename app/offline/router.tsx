import type { Database } from 'remix/data-table'
import { formData } from 'remix/middleware/form-data'
import { createContextKey, createRouter } from 'remix/router'
import type { Middleware } from 'remix/router'
import { render } from 'remix/spa'

import { browsePages } from '../actions/browse-pages.tsx'
import { itemPage } from '../actions/items/page.tsx'
import { latestPage, podcastPage } from '../actions/podcasts/page.tsx'
import { showPage } from '../actions/show-pages/page.tsx'
import upNextController from '../actions/up-next/controller.tsx'
import { audioSession, saveProgress, watchPage } from '../actions/watch/page.tsx'
import youtubeController from '../actions/youtube/controller.tsx'
import { musicPages } from '../actions/music/pages.tsx'
import playlistsController, { playlistDeleteController } from '../actions/music/playlists.tsx'
import type { ChangeRow } from '../data/playlist-changes.ts'
import { offlinePlaylistActions } from './playlists.ts'
import type { ProgressRow } from '../data/offline-pack.ts'
import type { LiveStatus } from '../data/status.ts'
import { progress } from '../data/tables.ts'
import type { User } from '../data/tables.ts'
import type { AppContext } from '../router.ts'
import { routes } from '../routes.ts'
import { Document } from './document.tsx'
import { offlineGamesPage, offlinePlayPage } from './games.tsx'
import { offlineState } from './state.ts'

// The offline pages' router: the server's own page actions, run in the app against the copy of
// what's on this device. Everything else (Manage, editing, adding podcasts…) needs the server.

const databaseKey = createContextKey<Database>()
const userKey = createContextKey<User | null>()

function offlineContext(db: Database, user: User | null): Middleware {
  return (context, next) => {
    context.set(databaseKey, db, { property: 'db' })
    context.set(userKey, user, { property: 'user' })
    offlineState.url = context.url
    return next()
  }
}

// Nothing runs in the background away from home.
const idleStatus: LiveStatus = {
  versions: { queue: 0, scans: 0, downloads: 0 },
  queue: { paused: false, current: null, waiting: 0, done: 0, failed: 0 },
  scans: {},
  downloads: { current: null, waiting: 0, done: 0, failed: 0 },
}

export function createOfflineRouter(db: Database, user: User | null, onProgress: (row: ProgressRow) => void, onChange: (row: ChangeRow) => void) {
  // Typed as the server's router: the page actions expect its context (db, user, render, formData).
  let router = createRouter<AppContext>({
    middleware: [offlineContext(db, user), formData(), render()] as never,
    defaultHandler(context) {
      if (context.request.method !== 'GET') return new Response('Not available away from home', { status: 503 })
      return context.render(
        <Document title="Away from home">
          <h1>Not available away from home</h1>
          <p>This page needs your server. It shows up again when you're home.</p>
          <p>
            <a href={routes.home.href()} class="button">
              Go to Home
            </a>
          </p>
        </Document>,
        { status: 503 },
      )
    },
  })

  for (let [name, action] of Object.entries(browsePages)) router.map(routes[name as keyof typeof browsePages], action as never)
  router.map(routes.showPages.show, showPage)
  router.map(routes.items.show, itemPage)
  router.map(routes.podcastPages.show, podcastPage)
  router.map(routes.podcastPages.latest, latestPage)
  router.map(routes.youtubePages.channel, youtubeController.actions.channel)
  router.map(routes.youtubePages.playlist, youtubeController.actions.playlist)
  router.map(routes.upNext.index, upNextController.actions.index)
  router.map(routes.upNext.list, upNextController.actions.list)
  router.map(routes.watch.show, watchPage)
  router.map(routes.watch.session, audioSession)
  router.map(routes.status, () => Response.json(idleStatus))
  // Music on the phone: its pages, and playing lists, shuffle, repeat and the queue
  // against what's downloaded (kept for this visit only; nothing goes back to the server).
  for (let name of ['index', 'songs', 'albums', 'artists', 'album', 'artist', 'play', 'next', 'previous', 'jump', 'mode', 'position', 'continue', 'queue', 'queueAdd', 'queueRemove', 'queueClear', 'queuePlay'] as const) {
    router.map(routes.musicPages[name], musicPages.actions[name] as never)
  }
  router.map(routes.musicPages.mix, musicPages.actions.mix as never)
  router.map(routes.musicPlaylists.index, playlistsController.actions.index as never)
  router.map(routes.musicPlaylists.show, playlistsController.actions.show as never)
  router.map(routes.musicPlaylists.pick, playlistsController.actions.pick as never)
  router.map(routes.musicPlaylists.delete.index, playlistDeleteController.actions.index as never)
  // Playlist changes: applied here and kept by the app, sent to TMS when it's home (app/data/playlist-changes.ts).
  let changes = offlinePlaylistActions(db, user, onChange)
  router.map(routes.musicPlaylists.create, changes.create as never)
  router.map(routes.musicPlaylists.add, changes.add as never)
  router.map(routes.musicPlaylists.update, changes.update as never)
  router.map(routes.musicPlaylists.remove, changes.remove as never)
  router.map(routes.musicPlaylists.move, changes.move as never)
  router.map(routes.musicPlaylists.delete.action, changes.delete as never)
  // Games kept on the phone by the app.
  router.map(routes.gamePages.index, offlineGamesPage as never)
  router.map(routes.gamePages.play, offlinePlayPage as never)

  // Saves progress like the server does, then hands the row to the app to keep for the next sync.
  router.map(routes.watch.progress, async (context) => {
    let response = await (saveProgress as (context: unknown) => Promise<Response>)(context)
    let row = context.user ? await db.find(progress, { user_id: context.user.id, item_id: context.params.itemId }) : null
    if (row) {
      onProgress({ user_id: row.user_id, item_id: row.item_id, position: Number(row.position), finished: Boolean(row.finished), updated_at: Number(row.updated_at) })
    }
    return response
  })

  return router
}
