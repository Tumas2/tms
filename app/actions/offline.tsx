import * as fs from 'node:fs'
import * as path from 'node:path'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'
import { openLazyFile } from 'remix/fs'
import { createFileResponse } from 'remix/response/file'
import { redirect } from 'remix/response/redirect'
import { createAction, createController } from 'remix/router'

import { isDirectPlayable } from '../data/audio.ts'
import { loadPackRows } from '../data/offline-pack.ts'
import type { OfflinePack, ProgressRow } from '../data/offline-pack.ts'
import { fileTracks } from '../data/relations.ts'
import { getCurrentJob } from '../data/current-job.ts'
import { serverBridge } from '../data/server-info.ts'
import { collections, itemInCollection, libraries, mediaFiles, mediaItems, playlistSongs, playlists, podcastInfo, podcasts, progress, sdrVersions, smallVersions, songs, users } from '../data/tables.ts'
import { canSee } from '../data/playlists.ts'
import { applyChange, isChangeRow } from '../data/playlist-changes.ts'
import type { ChangeRow } from '../data/playlist-changes.ts'
import { songFile } from './music/controller.tsx'
import { coversDir } from '../media/music-scan.ts'
import { resolveList, saveSongPosition } from '../data/music-player.ts'
import type { Image } from '../data/tables.ts'
import { loadUpNext, removeFromUpNext } from '../data/up-next.ts'
import { imagePath, imageSizes } from '../media/images.ts'
import { podcastsDir } from '../media/podcasts.ts'
import { canMakeSdr, canMakeSmall, isHdr, SDR_FOLDER, SMALL_AUDIO_BPS, SMALL_FOLDER, SMALL_VIDEO_BPS } from '../media/process.ts'
import { deleteSmallVersions, enqueueSdr, enqueueSmall } from '../media/queue.ts'
import { heightLabel } from '../ui/format.ts'
import { preparedHeight } from '../data/video-size.ts'
import { scaleAbove1080p } from '../data/settings.ts'
import { buildOfflineApp } from '../offline/build.ts'
import { emulatorFilePath, emulatorManifest } from '../media/emulators.ts'
import { profilesText } from '../media/profiles.ts'
import type { OfflineApp } from '../offline/build.ts'
import { routes } from '../routes.ts'

// Downloads in the app (native/). The app asks while it's connected:
// - /api/offline/app: the offline pages (built from the server's own page code) and their files
// - /api/offline/pack/:itemId: one item's rows and the files to download for it
// - /api/offline/progress: progress saved while away, in exchange for the server's
// The app's own pages call these from another origin, so they answer any origin (LAN-only server).

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }

// Built once per server start (a few hundred ms), when first asked.
let built: Promise<OfflineApp> | null = null
function offlineApp(): Promise<OfflineApp> {
  built ??= buildOfflineApp().catch((error) => {
    built = null
    throw error
  })
  return built
}

// The files in a folder (not its subfolders, such as 720p/), sorted.
function filesIn(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

function folderSize(dir: string): number {
  return filesIn(dir).reduce((sum, name) => sum + (sizeOf(path.join(dir, name)) ?? 0), 0)
}

// About how big an SDR copy comes out, before it's made: about 4 Mbit/s of picture, plus each sound track as it is.
const SDR_VIDEO_BPS = 4_000_000
const SDR_AUDIO_BPS = 384_000

interface VersionChoice {
  status: string
  size: number | null
  estimate: number
}

// What there is to download for a video item: its prepared file, and the versions that are made or can be made: the
// 720p version, and the SDR copy of an HDR or 10-bit video.
async function videoChoices(db: Database, itemId: string) {
  let files = await db.findMany(mediaFiles, { where: { item_id: itemId }, with: { tracks: fileTracks } })
  if (files.length === 0 || files.every((file) => isDirectPlayable(file.tracks))) return null
  let file = files.find((f) => f.process_status === 'done' && f.output_dir)
  if (!file?.output_dir) return null
  let small: VersionChoice | null = null
  // A 720p-only library: the prepared version is 720p already.
  let library = await db.find(libraries, file.library_id)
  if (library?.versions !== '720p' && canMakeSmall(file.tracks)) {
    let row = await db.find(smallVersions, file.id)
    let audio = file.tracks.filter((track) => track.kind === 'audio' && track.selected).length
    let estimate = Math.round((Number(file.duration ?? 0) * (SMALL_VIDEO_BPS + SMALL_AUDIO_BPS * audio)) / 8)
    small = { status: row?.status ?? 'none', size: row?.size ?? null, estimate }
  }
  // The SDR copy: not in a library that keeps them SDR only (the full version is SDR already).
  let sdr: VersionChoice | null = null
  if (library?.colours !== 'sdr' && canMakeSdr(file.tracks)) {
    let row = await db.find(sdrVersions, file.id)
    let audio = file.tracks.filter((track) => track.kind === 'audio' && track.selected).length
    // At most the full version's size: an 8-bit copy at about 4 Mbit/s isn't bigger (a 4K HDR film: 1.6 GB of 8 GB).
    let estimate = Math.min(Math.round((Number(file.duration ?? 0) * (SDR_VIDEO_BPS + SDR_AUDIO_BPS * audio)) / 8), folderSize(file.output_dir))
    sdr = { status: row?.status ?? 'none', size: row?.size ?? null, estimate }
  }
  // The full version's name in the choices: "1080p HDR", "4K", "720p".
  let video = file.tracks.find((track) => track.kind === 'video' && track.selected)
  let hdr = Boolean(video && isHdr(video) && library?.colours !== 'sdr')
  // Prepared before the height was kept: the video's own (or 1080p when "Scale 4K down" made it smaller).
  let height = file.output_height ?? (video ? preparedHeight(video, await scaleAbove1080p(db)) : null)
  let fullLabel = `${heightLabel(height)}${hdr ? ' HDR' : ''}`
  return { file, full: folderSize(file.output_dir), fullLabel, small, sdr }
}

function sizeOf(file: string): number | null {
  try {
    return fs.statSync(file).size
  } catch {
    return null
  }
}

export default createController(routes.offlineApi, {
  actions: {
    async app() {
      let app = await offlineApp()
      // bridge: the level these pages are built for; the app keeps it, and opens them away from home
      // only if it still talks that level.
      return Response.json({ version: app.version, index: app.index, files: app.manifest, bridge: serverBridge().level }, { headers: CORS })
    },

    async pack(context) {
      let userId = context.url.searchParams.get('user') ?? context.user?.id ?? null
      let asked = context.url.searchParams.get('quality')
      let quality: 'full' | '720p' | 'sdr' = asked === '720p' || asked === 'sdr' ? asked : 'full'
      if (userId && !(await context.db.find(users, userId))) return new Response('No such user', { status: 400, headers: CORS })
      // A song: its row, the playlists it's in that the user sees, its sound and cover.
      let song = await context.db.find(songs, context.params.itemId)
      if (song) {
        let user = userId ? await context.db.find(users, userId) : null
        let file = await songFile(context.db, song.id)
        if (!file) return new Response('Not ready to download yet', { status: 409, headers: CORS })
        let entries = await context.db.findMany(playlistSongs, { where: { song_id: song.id } })
        let lists = entries.length ? (await context.db.findMany(playlists, { where: inList(playlists.id, [...new Set(entries.map((entry) => entry.playlist_id))]) })).filter((list) => canSee(list, user)) : []
        let rows: OfflinePack['rows'] = {
          // Server folders mean nothing on the device. Parents before the rows that point at them.
          music_library: [{ id: song.library_id, root_path: '', created_at: 0 }],
          ...(user ? { user: [user as unknown as Record<string, unknown>] } : {}),
          song: [song as unknown as Record<string, unknown>],
          ...(lists.length ? { playlist: lists as unknown as Record<string, unknown>[] } : {}),
          ...(lists.length ? { playlist_song: entries.filter((entry) => lists.some((list) => list.id === entry.playlist_id)) as unknown as Record<string, unknown>[] } : {}),
        }
        let files: OfflinePack['files'] = [{ path: routes.musicPages.audio.href({ songId: song.id }), from: routes.musicPages.audio.href({ songId: song.id }), size: sizeOf(file.fullPath) }]
        if (song.cover) files.push({ path: routes.musicPages.cover.href({ name: song.cover }), from: routes.musicPages.cover.href({ name: song.cover }), size: sizeOf(path.join(coversDir, song.cover)) })
        let pack: OfflinePack = { version: 1, itemId: song.id, userId, quality: 'full', createdAt: Date.now(), rows, files }
        return Response.json(pack, { headers: CORS })
      }
      let found = await loadPackRows(context.db, context.params.itemId, userId)
      if (!found) return new Response('Item not found', { status: 404, headers: CORS })

      let files: OfflinePack['files'] = []
      let add = (servedAt: string, size: number | null, from = servedAt) => files.push({ path: servedAt, from, size })
      let withTracks = await context.db.findMany(mediaFiles, {
        where: { item_id: context.params.itemId },
        with: { tracks: fileTracks },
      })
      if (withTracks.length > 0 && withTracks.every((file) => isDirectPlayable(file.tracks))) {
        // Audiobooks (and other plain audio) play their original files.
        for (let file of withTracks) {
          let library = await context.db.find(libraries, file.library_id)
          add(routes.watch.original.href({ fileId: file.id }), library ? sizeOf(path.resolve(library.root_path, file.relative_path)) : null)
        }
      } else {
        // Video plays the prepared stream folder, like the play page.
        let file = found.files.find((f) => f.process_status === 'done' && f.output_dir)
        if (!file && withTracks.length > 0) return new Response('Not ready to download yet', { status: 409, headers: CORS })
        if (file?.output_dir) {
          let dir = file.output_dir
          let stream = (name: string) => routes.watch.stream.href({ fileId: file.id, path: name })
          if (quality === '720p' || quality === 'sdr') {
            // The 720p version or the SDR copy, kept on the device at the full version's paths (the pages don't
            // change), with the full version's subtitles.
            let made = await context.db.find(quality === '720p' ? smallVersions : sdrVersions, file.id)
            if (made?.status !== 'done') {
              let job = getCurrentJob()
              let progress = job?.kind === quality && job.fileId === file.id ? job.progress : null
              return Response.json({ preparing: true, status: made?.status ?? 'none', progress, error: made?.error ?? null }, { status: 409, headers: CORS })
            }
            let folder = quality === '720p' ? SMALL_FOLDER : SDR_FOLDER
            let versionDir = path.join(dir, folder)
            for (let name of filesIn(versionDir)) add(stream(name), sizeOf(path.join(versionDir, name)), stream(`${folder}/${name}`))
            for (let name of filesIn(dir).filter((n) => n.endsWith('.vtt') || n.endsWith('.ass'))) add(stream(name), sizeOf(path.join(dir, name)))
          } else {
            for (let name of filesIn(dir)) add(stream(name), sizeOf(path.join(dir, name)))
          }
        }
      }
      let episode = await context.db.find(podcastInfo, context.params.itemId)
      if (episode?.download_status === 'done' && episode.download_path) {
        add(routes.episodes.audio.href({ itemId: episode.item_id }), sizeOf(path.resolve(podcastsDir, episode.download_path)))
      }
      for (let image of (found.rows.image ?? []) as unknown as Image[]) {
        for (let size of imageSizes) add(routes.images.show.href({ imageId: image.id, size }), sizeOf(imagePath(image, size)))
      }
      for (let remote of found.remote) add(remote.path, null, remote.from)

      let pack: OfflinePack = { version: 1, itemId: context.params.itemId, userId, quality, createdAt: Date.now(), rows: found.rows, files }
      return Response.json(pack, { headers: CORS })
    },

    // GET ?items=a,b,c → { [itemId]: { full, fullLabel, small, sdr } } for the Download choices: the full version's
    // size and name ("1080p HDR"), the 720p version (null when the video is 720p or smaller already) and the SDR copy
    // (null when the video isn't HDR or 10-bit), each with its status ('none', 'queued', 'processing', 'done',
    // 'failed'), its size once made, and an estimate.
    async sizes(context) {
      let ids = (context.url.searchParams.get('items') ?? '').split(',').filter(Boolean).slice(0, 200)
      let result: Record<string, { full: number; fullLabel: string; small: VersionChoice | null; sdr: VersionChoice | null }> = {}
      for (let id of ids) {
        let choices = await videoChoices(context.db, id)
        if (choices) result[id] = { full: choices.full, fullLabel: choices.fullLabel, small: choices.small, sdr: choices.sdr }
      }
      return Response.json(result, { headers: CORS })
    },

    // → { list, label, itemIds } (songIds too, the same, for apps from before podcasts), or 404 when the list is gone or
    // not the user's to see. Lists: a playlist, album or artist (playable songs, in order); 'podcast:<id>' (its
    // episodes from the last 14 days the user hasn't listened to, newest first, at most 10: "Keep new episodes on this
    // phone"); 'upnext' (the podcast episodes in the user's Up next). Something that drops off a list is removed
    // from the phone a day later by the app.
    async list(context) {
      let list = context.url.searchParams.get('list') ?? ''
      let user = await context.db.find(users, context.url.searchParams.get('user') ?? '')
      if (!user) return new Response('Not found', { status: 404, headers: CORS })
      let answer = (label: string, itemIds: string[]) => Response.json({ list, label, itemIds, songIds: itemIds }, { headers: CORS })
      if (list === 'upnext') {
        let ids = await loadUpNext(context.db, user.id)
        let episodes = ids.length ? new Set((await context.db.findMany(podcastInfo, { where: inList(podcastInfo.item_id, ids) })).map((info) => info.item_id)) : new Set()
        return answer('Up next', ids.filter((id) => episodes.has(id)))
      }
      if (list.startsWith('podcast:')) {
        let podcast = await context.db.find(podcasts, list.slice('podcast:'.length))
        if (!podcast) return new Response('Not found', { status: 404, headers: CORS })
        let links = await context.db.findMany(itemInCollection, { where: { collection_id: podcast.collection_id } })
        let ids = links.map((link) => link.item_id)
        let since = new Date(Date.now() - 14 * 24 * 3600_000).toISOString().slice(0, 10)
        let [infos, heard, item] = await Promise.all([
          ids.length ? context.db.findMany(podcastInfo, { where: inList(podcastInfo.item_id, ids) }) : Promise.resolve([]),
          ids.length ? context.db.findMany(progress, { where: { user_id: user.id, finished: true } }) : Promise.resolve([]),
          context.db.find(collections, podcast.collection_id),
        ])
        let listened = new Set(heard.map((row) => row.item_id))
        let fresh = infos
          .filter((info) => (info.release_date ?? '') >= since && !listened.has(info.item_id))
          .sort((a, b) => (b.release_date ?? '').localeCompare(a.release_date ?? ''))
          .slice(0, 10)
        return answer(item?.title ?? 'Podcast', fresh.map((info) => info.item_id))
      }
      if (!/^(playlist|album|artist):./.test(list)) return new Response('Not found', { status: 404, headers: CORS })
      if (list.startsWith('playlist:')) {
        let playlist = await context.db.find(playlists, list.slice('playlist:'.length))
        if (!playlist || !canSee(playlist, user)) return new Response('Not found', { status: 404, headers: CORS })
      }
      let resolved = await resolveList(context.db, list)
      if (!resolved) return new Response('Not found', { status: 404, headers: CORS })
      return answer(resolved.label, resolved.songs.map((song) => song.id))
    },

    // Asks for the item's 720p version (made by the queue) → { status, progress }.
    async small(context) {
      let choices = await videoChoices(context.db, context.params.itemId)
      if (!choices?.small) return new Response('No smaller version for this item', { status: 400, headers: CORS })
      await enqueueSmall(context.db, choices.file.id)
      let row = await context.db.find(smallVersions, choices.file.id)
      let job = getCurrentJob()
      let progress = job?.kind === '720p' && job.fileId === choices.file.id ? job.progress : null
      return Response.json({ status: row?.status ?? 'queued', progress }, { headers: CORS })
    },

    // Asks for the item's SDR copy (made by the queue) → { status, progress }.
    async sdr(context) {
      let choices = await videoChoices(context.db, context.params.itemId)
      if (!choices?.sdr) return new Response('No SDR copy for this item', { status: 400, headers: CORS })
      await enqueueSdr(context.db, choices.file.id)
      let row = await context.db.find(sdrVersions, choices.file.id)
      let job = getCurrentJob()
      let progress = job?.kind === 'sdr' && job.fileId === choices.file.id ? job.progress : null
      return Response.json({ status: row?.status ?? 'queued', progress }, { headers: CORS })
    },

    // Deletes the item's 720p version from the server, once made → { deleted } (how many). The app
    // calls it when "Also delete the 720p version from the server" was ticked, right away or, away
    // from home, the next time it connects.
    async deleteSmall(context) {
      let files = await context.db.findMany(mediaFiles, { where: { item_id: context.params.itemId } })
      let made = []
      for (let file of files) if ((await context.db.find(smallVersions, file.id))?.status === 'done') made.push(file.id)
      await deleteSmallVersions(context.db, made)
      return Response.json({ deleted: made.length }, { headers: CORS })
    },

    // Body (JSON, sent as text/plain so other origins need no preflight):
    // { userId, rows: ProgressRow[], items: string[] }. Newer progress wins on each side; the
    // answer is the server's progress for `items` after the merge.
    async progress(context) {
      let body = (await context.request.json().catch(() => null)) as { userId?: string; rows?: ProgressRow[]; items?: string[] } | null
      let userId = body?.userId
      if (!body || !userId || !(await context.db.find(users, userId))) return new Response('No such user', { status: 400, headers: CORS })
      // Playlist changes made away from home (app/data/playlist-changes.ts), applied in the order made.
      let user = await context.db.find(users, userId)
      let changes = ((body.rows ?? []) as unknown as ChangeRow[]).filter((row) => isChangeRow(row) && row.user_id === userId && row.change).sort((a, b) => a.item_id.localeCompare(b.item_id))
      for (let row of changes) {
        try {
          await applyChange(context.db, user!, row.change, Number(row.updated_at) || Date.now())
        } catch (error) {
          console.error('A playlist change from a phone failed:', row.change, error)
        }
      }
      for (let row of body.rows ?? []) {
        if (isChangeRow(row)) continue
        if (row.user_id !== userId || typeof row.item_id !== 'string' || !Number.isFinite(row.position)) continue
        // A song (the phone's player saves songs this way too): where the user is in their music.
        if (!(await context.db.find(mediaItems, row.item_id))) {
          let song = await context.db.find(songs, row.item_id)
          // Past the song's end: the app's player in a mix, where the position is in the whole list (its plays come
          // as play changes instead).
          if (song && row.position <= Number(song.duration ?? 0) + 5) {
            await saveSongPosition(context.db, userId, row.item_id, row.position, Boolean(row.finished), row.updated_at)
          }
          continue
        }
        let current = await context.db.find(progress, { user_id: userId, item_id: row.item_id })
        if (current && Number(current.updated_at) >= row.updated_at) continue
        if (row.finished) await removeFromUpNext(context.db, userId, row.item_id)
        await context.db.query(progress).upsert({
          user_id: userId,
          item_id: row.item_id,
          position: row.position,
          finished: Boolean(row.finished),
          updated_at: row.updated_at,
        })
      }
      let items = (body.items ?? []).filter((id) => typeof id === 'string')
      let rows: ProgressRow[] = []
      for (let itemId of items) {
        let row = await context.db.find(progress, { user_id: userId, item_id: itemId })
        if (row) rows.push({ user_id: row.user_id, item_id: row.item_id, position: Number(row.position), finished: Boolean(row.finished), updated_at: Number(row.updated_at) })
      }
      return Response.json({ progress: rows }, { headers: CORS })
    },
  },
})

// The offline pages' files, under /offline-app/<version>/.
export const offlineFiles = createAction(routes.offlineFiles, async (context) => {
  let app = await offlineApp()
  let file = app.files.get(context.url.pathname)
  if (!file) return new Response('Not found', { status: 404 })
  // The version is in the path, so a file never changes.
  return new Response(file.body as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': file.type, 'Cache-Control': 'public, max-age=31536000, immutable' } })
})

// Online, /podcast-art/<id> sends the browser to the feed's image (offline, the app serves its copy).
export const podcastArt = createAction(routes.podcastArt, async (context) => {
  let podcast = await context.db.find(podcasts, context.params.podcastId)
  return podcast?.image_url ? redirect(podcast.image_url, 302) : new Response('Not found', { status: 404 })
})

// The device profile rules for the TMS apps (app/media/profiles.ts).
export const profilesAction = createAction(routes.profiles, () => {
  let text = profilesText()
  if (!text) return new Response('No profiles', { status: 404, headers: CORS })
  return new Response(text, { headers: { ...CORS, 'Content-Type': 'application/json' } })
})

// The emulators for the TMS apps (app/media/emulators.ts): the manifest with each file's address
// on this server (null when this server doesn't have it), and the files.
export const emulatorsController = createController(routes.emulators, {
  actions: {
    manifest() {
      let manifest = emulatorManifest()
      if (!manifest) return new Response('No emulators', { status: 404, headers: CORS })
      let withUrls = <T extends { files: Record<string, { file: string }> }>(entry: T) => ({
        ...entry,
        files: Object.fromEntries(
          Object.entries(entry.files).map(([platform, file]) => [
            platform,
            { ...file, url: emulatorFilePath(manifest.snapshot, file.file) ? routes.emulators.file.href({ snapshot: manifest.snapshot, file: file.file }) : null },
          ]),
        ),
      })
      let frontends = Object.fromEntries(Object.entries(manifest.frontends ?? {}).map(([name, entry]) => [name, withUrls(entry)]))
      let cores = Object.fromEntries(
        Object.entries(manifest.cores).map(([core, entry]) => [
          core,
          {
            ...entry,
            files: Object.fromEntries(
              Object.entries(entry.files).map(([platform, file]) => [
                platform,
                { ...file, url: emulatorFilePath(manifest.snapshot, file.file) ? routes.emulators.file.href({ snapshot: manifest.snapshot, file: file.file }) : null },
              ]),
            ),
          },
        ]),
      )
      return Response.json({ ...manifest, cores, frontends }, { headers: CORS })
    },
    async file(context) {
      let full = emulatorFilePath(context.params.snapshot, context.params.file)
      if (!full) return new Response('Not found', { status: 404, headers: CORS })
      // A snapshot never changes: cached for good.
      return createFileResponse(openLazyFile(full, { type: 'application/zip' }), context.request, {
        cacheControl: 'public, max-age=31536000, immutable',
      })
    },
  },
})
