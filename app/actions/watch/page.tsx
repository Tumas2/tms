// The play page, the audio player's details and saving progress: shared by the server and the
// app's offline pages (no server-only imports). The files themselves are served by the controller.
import { redirect } from 'remix/response/redirect'
import { createAction } from 'remix/router'

import { buildAudioSession } from '../../data/audio-session.ts'
import { episodeCode, itemCrumbs, loadReady } from '../../data/browse.ts'
import { loadEpisodeAssignments, loadShowEpisodes } from '../../data/shows.ts'
import { tileColour } from '../../ui/public/icons.tsx'
import { audioCodes } from '../../ui/public/languages.ts'
import { ChapterList, NowPlaying } from '../../ui/public/player-ui.tsx'
import { fileTracks } from '../../data/relations.ts'
import { extraVersions, mediaFiles, mediaItems, progress, sdrVersions, smallVersions, songs } from '../../data/tables.ts'
import { songSession } from '../../data/music-player.ts'
import type { MediaItem } from '../../data/tables.ts'
import { removeFromUpNext } from '../../data/up-next.ts'
import { notePlayback } from '../../data/activity.ts'
import { routes } from '../../routes.ts'
import { Document } from '../document.tsx'
import { Player } from './public/player.tsx'
import { loadPlaylistContext } from './playlist.ts'
import type { PlaylistContext } from './playlist.ts'
import { coverText } from '../../ui/cards.tsx'
import { loadPlacements } from '../../data/youtube.ts'
import type { NextVideo, SubtitleSource, VideoVersion } from './public/player.tsx'
import { preparedHeight, SDR_FOLDER, SMALL_FOLDER } from '../../data/video-size.ts'
import { scaleAbove1080p } from '../../data/settings.ts'
import { heightLabel } from '../../ui/format.ts'
import type { Database } from 'remix/data-table'

// The episode after this one in its show (the next season's first after a season's last), if it's ready to play.
async function nextEpisode(db: Database, item: MediaItem): Promise<NextVideo | null> {
  if (item.type !== 'episode') return null
  let show = (await loadEpisodeAssignments(db, [item.id])).get(item.id)?.show
  if (!show) return null
  let rows = await loadShowEpisodes(db, show.id)
  let after = rows.slice(rows.findIndex((row) => row.itemId === item.id) + 1)
  if (after.length === 0 || after.length === rows.length) return null
  let ready = await loadReady(db, after.map((row) => row.itemId))
  for (let row of after) {
    if (!ready.has(row.itemId)) continue
    let next = await db.find(mediaItems, row.itemId)
    if (!next?.reviewed) continue
    return { href: routes.watch.show.href({ itemId: next.id }), title: `${episodeCode(row.season, row.episode)} ${next.title}`.trim(), label: 'Next episode' }
  }
  return null
}

export const watchPage = createAction(routes.watch.show, async (context) => {
  let item = await context.db.find(mediaItems, context.params.itemId)
  // An audiobook's player is on its own page now; old
  // links and bookmarks go there, keeping ?t=, ?from= and ?play=.
  if (item?.type === 'audiobook') return redirect(`${routes.items.show.href({ itemId: item.id })}${context.url.search}`, 303)
  if (!item) return new Response('Item not found', { status: 404 })
  let files = await context.db.findMany(mediaFiles, {
    where: { item_id: item.id },
    orderBy: ['relative_path', 'asc'],
    with: { tracks: fileTracks.orderBy('stream_index', 'asc') },
  })
  let crumbs = [...(await itemCrumbs(context.db, item)).slice(0, -1), { label: item.title, href: routes.items.show.href({ itemId: item.id }) }, { label: 'Play' }]
  let saved = context.user ? await context.db.find(progress, { user_id: context.user.id, item_id: item.id }) : null
  let progressUrl = context.user ? routes.watch.progress.href({ itemId: item.id }) : null
  let noUser = !context.user && (
    <p class="muted">
      No user picked, so your progress isn't saved. <a href={routes.users.index.href()}>Pick a user</a>.
    </p>
  )
  // ?t=seconds starts at a given point (e.g. a chapter); ?from=start starts over.
  let asked = Number(context.url.searchParams.get('t'))
  let fromStart = context.url.searchParams.get('from') === 'start'
  let resumeAt = (duration: number) =>
    Number.isFinite(asked) && asked > 0
      ? asked
      : !fromStart && saved && !saved.finished && Number(saved.position) > 5 && Number(saved.position) < duration - 5
        ? Number(saved.position)
        : 0

  // Audio (podcast episodes, audiobooks): the shared player, which keeps playing on other pages.
  let session = await buildAudioSession(context.db, context.user, item, {
    at: Number.isFinite(asked) && asked > 0 ? asked : null,
    fromStart,
  })
  if (session) {
    return context.render(
      <Document title={item.title} nav={item.type === 'podcast' ? 'podcasts' : 'audiobooks'} crumbs={crumbs}>
        <div class="listen">
          <section class="now-playing" aria-label="Now playing">
            <span class="cover cover-square" style={session.cover ? undefined : `background: ${tileColour(item.title)}`}>
              {session.cover ? <img src={session.cover} alt="" /> : <span class="cover-title">{coverText(item.title)}</span>}
            </span>
            <div>
              <h1>{item.title}</h1>
              {session.subtitle && <p class="muted">{session.subtitle}</p>}
            </div>
            {noUser}
            {/* Opening never starts it; only Play does (?play=1 from a Play button). */}
            <NowPlaying session={session} autoplay={context.url.searchParams.get('play') === '1'} />
          </section>
          {session.chapters.length > 0 && (
            <section class="chapters-side" aria-label="Chapters">
              <h2>Chapters</h2>
              <ChapterList session={session} />
            </section>
          )}
          {item.type === 'podcast' && item.description && (
            <section class="chapters-side" aria-label="Show notes">
              <h2>Show notes</h2>
              <p class="description">{item.description}</p>
            </section>
          )}
        </div>
      </Document>,
    )
  }

  let file = files.find((f) => f.process_status === 'done')
  // The item's page has Play, "Convert now" and Edit.
  if (!file) return redirect(routes.items.show.href({ itemId: item.id }), 303)

  let subtitles: SubtitleSource[] = file.tracks
    .filter((track) => track.kind === 'subtitle' && track.output_path?.endsWith('.vtt'))
    .map((track, i) => ({
      src: routes.watch.stream.href({ fileId: file.id, path: track.output_path! }),
      label: track.name || track.language || `Subtitle ${i + 1}`,
      language: track.language ?? '',
    }))

  // The prepared versions: the full one, and 720p when its library keeps both.
  let videoTrack = file.tracks.find((track) => track.kind === 'video' && track.selected)
  let fullHeight = file.output_height ?? (videoTrack ? preparedHeight(videoTrack, await scaleAbove1080p(context.db)) : null)
  let versions: VideoVersion[] = [{ id: 'full', label: heightLabel(fullHeight), src: routes.watch.stream.href({ fileId: file.id, path: 'master.m3u8' }) }]
  if ((await context.db.find(smallVersions, file.id))?.status === 'done') {
    versions.push({ id: '720p', label: '720p', src: routes.watch.stream.href({ fileId: file.id, path: `${SMALL_FOLDER}/master.m3u8` }) })
  }
  // The SDR copy of an HDR or 10-bit video: weak boxes play it by themselves (their profile says so).
  if ((await context.db.find(sdrVersions, file.id))?.status === 'done') {
    versions.push({ id: 'sdr', label: `${heightLabel(Math.min(fullHeight ?? 1080, 1080))} SDR`, src: routes.watch.stream.href({ fileId: file.id, path: `${SDR_FOLDER}/master.m3u8` }) })
  }

  // Other kept copies (they come with an export).
  for (let extra of await context.db.findMany(extraVersions, { where: { file_id: file.id, purpose: 'kept', status: 'done' } })) {
    if (extra.version !== '1080p' && extra.version !== '720p-sdr') continue
    versions.push({ id: extra.version, label: extra.version === '1080p' ? '1080p' : '720p SDR', src: routes.watch.stream.href({ fileId: file.id, path: `${extra.version}/master.m3u8` }) })
  }

  // Resume where the user left off, unless they finished it, barely started or asked to start over.
  let startPosition = resumeAt(Infinity)
  // "Play all" on a playlist: the next video starts when this one ends. An episode: the next episode.
  let playlistId = context.url.searchParams.get('playlist')
  let playlist: PlaylistContext | null = null
  if (playlistId) playlist = await loadPlaylistContext(context.db, context.user, playlistId, item.id)
  let next: NextVideo | null = playlist?.next
    ? { href: `${playlist.hrefFor(playlist.next.item.id)}&autoplay=1`, title: playlist.next.item.title, label: `Next in ${playlist.playlist.title}` }
    : await nextEpisode(context.db, item)
  let placement = item.type === 'youtube' ? (await loadPlacements(context.db, [item.id])).get(item.id) : undefined
  // Above the title: the show, channel or playlist it belongs to. The title: the episode's code and name.
  let parent = crumbs.length >= 4 ? crumbs[crumbs.length - 3].label : null
  let title = crumbs[crumbs.length - 2]?.label ?? item.title

  return context.render(
    <Document title={item.title} bare>
      <Player
        key={file.id}
        versions={versions}
        subtitles={subtitles}
        startPosition={startPosition}
        progressUrl={progressUrl}
        length={file.duration ? Number(file.duration) : null}
        title={title}
        context={playlist ? playlist.playlist.title : (placement?.channel?.title ?? parent)}
        backHref={routes.items.show.href({ itemId: item.id })}
        next={next}
        note={context.user ? null : "No user picked, so your progress isn't saved."}
        audioLanguages={audioCodes(context.user?.audio_language)}
      />
    </Document>,
  )
})

// The audio player's details for an item, e.g. the next episode in Up next.
export const audioSession = createAction(routes.watch.session, async (context) => {
  let item = await context.db.find(mediaItems, context.params.itemId)
  let asked = Number(context.url.searchParams.get('t'))
  if (!item) {
    // Songs aren't items but play in the same player, by their own id.
    let song = await context.db.find(songs, context.params.itemId)
    let session = song ? await songSession(context.db, context.user, song, Number.isFinite(asked) && asked > 0 ? asked : null) : null
    if (!session) return new Response('Item not found', { status: 404 })
    return Response.json(session, { headers: { 'Cache-Control': 'no-store' } })
  }
  let session = await buildAudioSession(context.db, context.user, item, { at: Number.isFinite(asked) && asked > 0 ? asked : null })
  if (!session) return new Response('Not audio', { status: 404 })
  return Response.json(session, { headers: { 'Cache-Control': 'no-store' } })
})

// The active user's position and when it was saved, or null: a tab asks, to catch up with another device.
export const positionNow = createAction(routes.watch.position, async (context) => {
  let row = context.user ? await context.db.find(progress, { user_id: context.user.id, item_id: context.params.itemId }) : null
  let answer = row ? { position: Number(row.position), finished: Boolean(row.finished), updatedAt: Number(row.updated_at) } : null
  return Response.json(answer, { headers: { 'Cache-Control': 'no-store' } })
})

// Saves the active user's position. Sent by the player while playing, on pause and when leaving.
export const saveProgress = createAction(routes.watch.progress, async (context) => {
  if (!context.user) return new Response('No user picked', { status: 400 })
  let item = await context.db.find(mediaItems, context.params.itemId)
  if (!item) return new Response('Item not found', { status: 404 })
  let position = Number(context.formData.get('position'))
  let duration = Number(context.formData.get('duration'))
  if (!Number.isFinite(position) || position < 0) return new Response('Bad position', { status: 400 })
  notePlayback()
  // Counts as watched near the end (credits), or when playback reached the end.
  let finished =
    context.formData.get('ended') === 'yes' || (Number.isFinite(duration) && duration > 0 && position >= duration * 0.95)
  // A finished episode leaves Up next.
  if (finished) await removeFromUpNext(context.db, context.user.id, item.id)
  await context.db.query(progress).upsert({
    user_id: context.user.id,
    item_id: item.id,
    position,
    finished,
    updated_at: Date.now(),
  })
  return new Response(null, { status: 204 })
})
