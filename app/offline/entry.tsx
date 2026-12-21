import { run } from 'remix/spa'

import { onSongPlayed } from '../data/music-player.ts'
import { applyChange, changeRow, isChangeRow } from '../data/playlist-changes.ts'
import type { ChangeRow } from '../data/playlist-changes.ts'
import { users } from '../data/tables.ts'
import { openOfflineDatabase } from './database.ts'
import { getHost } from './host.ts'
import { createOfflineRouter } from './router.tsx'
import { offlineState } from './state.ts'

// The app's offline pages: TMS's own pages, run in the app with no server.

// Paths the app serves itself: downloaded files, and its own /__app/ calls. Everything else goes to the
// in-page router.
const FILE_PATHS = ['/stream/', '/original/', '/images/', '/episode/', '/podcast-art/', '/music/covers/', '/fonts/', '/offline-app/', '/__app/']
// A song's sound (/music/songs/<id>/audio), not the Songs page or a song's edit page.
const SONG_FILE = /^\/music\/songs\/[^/]+\/audio$/

let host = getHost()
let [packs, saved, played] = await Promise.all([host.packs(), host.progress(), audioPositions()])
// The person who downloaded most recently is the one using the pages away from home.
let userId = [...packs].sort((a, b) => b.createdAt - a.createdAt).find((pack) => pack.userId)?.userId ?? null
// Where the phone's own audio player got to (tmsApp.audio), newer than the pages may know.
if (userId) saved = [...saved, ...played.map((p) => ({ user_id: userId, item_id: p.itemId, position: p.position, finished: false, updated_at: p.updatedAt }))]
// Playlist changes made away from home travel with the progress rows (app/data/playlist-changes.ts):
// they're not progress, they're applied again on what's downloaded, in the order they were made.
let changes = (saved as unknown as ChangeRow[]).filter(isChangeRow).sort((a, b) => a.item_id.localeCompare(b.item_id))
saved = saved.filter((row) => !isChangeRow(row))
let db = await openOfflineDatabase(packs, saved)
let user = userId ? await db.find(users, userId) : null
if (user) for (let row of changes) await applyChange(db, user, row.change, row.updated_at).catch(() => {})
offlineState.userName = user?.name ?? null
offlineState.serverName = host.serverName
offlineState.startPage = host.startPage

let router = createOfflineRouter(
  db,
  user,
  (row) => void host.saveProgress(row),
  (row) => void host.saveProgress(row as never),
)

// Songs played away from home in the pages' player: kept with the progress rows, counted by TMS when home.
onSongPlayed((play) => {
  if (user && play.userId === user.id) void host.saveProgress(changeRow(user, { kind: 'play', playId: play.playId, songId: play.songId, at: play.at }) as never)
})

async function audioPositions(): Promise<{ itemId: string; position: number; updatedAt: number }[]> {
  let audio = (window as { tmsApp?: { audio?: { positions?: () => Promise<{ itemId: string; position: number; updatedAt: number }[]> } } }).tmsApp?.audio
  return (await audio?.positions?.().catch(() => [])) ?? []
}

// The player asks the server for JSON (session, progress, Up next). Here the router answers.
function forRouter(url: URL): boolean {
  return url.origin === location.origin && !FILE_PATHS.some((prefix) => url.pathname.startsWith(prefix)) && !SONG_FILE.test(url.pathname)
}
let networkFetch = window.fetch.bind(window)
window.fetch = (input, init) => {
  let request = new Request(input, init)
  return forRouter(new URL(request.url)) ? router.fetch(request) : networkFetch(request)
}
let networkBeacon = navigator.sendBeacon.bind(navigator)
navigator.sendBeacon = (url, data) => {
  let target = new URL(url, location.href)
  if (!forRouter(target)) return networkBeacon(url, data)
  void router.fetch(new Request(target, { method: 'POST', body: data as BodyInit | null }))
  return true
}

run(router, { fallback: <p class="muted">Loading…</p> })
