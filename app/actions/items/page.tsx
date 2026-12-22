// The item page (movie, episode, audiobook, YouTube video), shared by the server and the app's
// offline pages (no server-only imports).
import type { Handle } from 'remix/component'
import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createAction } from 'remix/router'

import { bookChapters } from '../../data/audio.ts'
import { episodeCode, itemCrumbs, loadWatched, reviewHref } from '../../data/browse.ts'
import type { Watched } from '../../data/browse.ts'
import { loadItem } from '../../data/items.ts'
import { loadExtras, noExtras } from '../../data/extras.ts'
import type { Extras } from '../../data/extras.ts'
import { ExtrasLine } from '../../ui/extras.tsx'
import type { ItemData } from '../../data/items.ts'
import { podcastOfEpisode } from '../../data/podcast-data.ts'
import { loadShowEpisodes } from '../../data/shows.ts'
import { loadPlacements } from '../../data/youtube.ts'
import type { Placement } from '../../data/youtube.ts'
import { mediaItems, smallVersions } from '../../data/tables.ts'
import type { MediaItem } from '../../data/tables.ts'
import { getCurrentJob } from '../../data/current-job.ts'
import { routes } from '../../routes.ts'
import { Cover, formatDuration, InfoCard, MoreMenu, ProgressBar, Tick, timeLeft } from '../../ui/cards.tsx'
import type { CoverShape } from '../../ui/cards.tsx'
import { formatSize, formatTime, heightLabel, processingLabel, summarizeTracks, trackSummary } from '../../ui/format.ts'
import { scaleAbove1080p } from '../../data/settings.ts'
import { preparedHeight } from '../../data/video-size.ts'
import { QualityPick } from '../../ui/public/quality.tsx'
import type { Crumb } from '../document.tsx'
import { Document, navForCrumbs } from '../document.tsx'
import { PhoneDownload } from '../../ui/public/downloads.tsx'
import { findIncomplete } from '../../data/incomplete.ts'
import { ReadyStatus } from './status.tsx'
import { buildAudioSession } from '../../data/audio-session.ts'
import type { AudioSession } from '../../ui/public/player-store.ts'
import { ChapterList, NowPlaying } from '../../ui/public/player-ui.tsx'

interface Neighbours {
  previous: MediaItem | null
  next: MediaItem | null
}

// The episodes before and after this one in its show (reviewed ones only, like the show page).
async function loadNeighbours(db: Database, data: ItemData): Promise<Neighbours> {
  let show = data.episode?.show
  if (!show) return { previous: null, next: null }
  let rows = await loadShowEpisodes(db, show.id)
  let items = await db.findMany(mediaItems, { where: inList(mediaItems.id, rows.map((row) => row.itemId)) })
  let ordered = rows.flatMap((row) => items.filter((item) => item.id === row.itemId && item.reviewed))
  let i = ordered.findIndex((item) => item.id === data.item.id)
  if (i === -1) return { previous: null, next: null }
  return { previous: ordered[i - 1] ?? null, next: ordered[i + 1] ?? null }
}

const eyebrows: Record<MediaItem['type'], string> = {
  movie: 'Movie',
  episode: 'Episode',
  audiobook: 'Audiobook',
  podcast: 'Podcast episode',
  youtube: 'YouTube video',
}

function shapeFor(type: MediaItem['type']): CoverShape {
  return type === 'movie' ? 'poster' : type === 'audiobook' || type === 'podcast' ? 'square' : 'wide'
}

// What was prepared: the full version's label ("1080p", "4K"), and whether a 720p
// copy can be picked too. Null when nothing is prepared yet.
interface Prepared {
  fullLabel: string
  small: boolean
}

async function loadPrepared(db: Database, data: ItemData): Promise<Prepared | null> {
  let file = data.files.find((f) => f.process_status === 'done')
  if (!file) return null
  let track = file.tracks.find((t) => t.kind === 'video' && t.selected)
  let height = file.output_height ?? (track ? preparedHeight(track, await scaleAbove1080p(db)) : null)
  return { fullLabel: heightLabel(height), small: (await db.find(smallVersions, file.id))?.status === 'done' }
}

// Audio / Subtitles / Video cards for a video item.
function TrackCards(handle: Handle<{ data: ItemData; prepared: Prepared | null }>) {
  return () => {
    let { files, direct } = handle.props.data
    let prepared = handle.props.prepared
    let tracks = files.flatMap((file) => file.tracks).filter((track) => track.selected)
    let video = tracks.find((track) => track.kind === 'video')
    if (!video) return null
    let audio = tracks.filter((track) => track.kind === 'audio')
    let subtitles = tracks.filter((track) => track.kind === 'subtitle')
    let details: Record<string, unknown> = video.details ? JSON.parse(video.details) : {}
    let ready = direct || files.some((file) => file.process_status === 'done')
    return (
      <div class="info-cards">
        <InfoCard label="Audio">
          <strong>{audio.length ? trackSummary(audio[0]) : 'None'}</strong>
          {audio.length > 1 && <span class="muted">{audio.slice(1).map(trackSummary).join(', ')}</span>}
        </InfoCard>
        <InfoCard label="Subtitles">
          <strong>{subtitles.length ? [...new Set(subtitles.map(trackSummary))].join(', ') : 'None'}</strong>
          {subtitles.length > 0 && <span class="muted">Switch while watching</span>}
        </InfoCard>
        <InfoCard label="Video">
          <strong>
            {prepared
              ? `${prepared.fullLabel}${prepared.small ? ' and 720p' : ''}`
              : [details.height ? `${details.height}p` : null, video.codec?.toUpperCase()].filter(Boolean).join(' · ')}
          </strong>
          <span class="muted">{ready ? 'Ready to stream' : 'Not ready yet'}</span>
        </InfoCard>
      </div>
    )
  }
}

function ItemPage(
  handle: Handle<{
    data: ItemData
    crumbs: Crumb[]
    watched: Watched | undefined
    neighbours: Neighbours
    video: Placement | null
    userId: string | null
    extras: Extras
    prepared: Prepared | null
    // An audiobook: its player is on this page. Started only by Play, or ?play=1 from a Play button elsewhere.
    session?: AudioSession | null
    autoplay?: boolean
  }>,
) {
  return () => {
    let { data, crumbs, watched, neighbours, video, userId, extras, prepared, session, autoplay } = handle.props
    let { item, files, year, episode, images } = data
    let cover = images.find((image) => image.kind === 'cover')
    let gallery = images.filter((image) => image.kind === 'gallery')
    let editHref = routes.items.edit.index.href({ itemId: item.id })
    let job = getCurrentJob()
    let book = bookChapters(files)
    let duration = files.reduce((sum, file) => sum + Number(file.duration ?? 0), 0)
    let started = watched && !watched.finished && watched.position > 5
    let incomplete = findIncomplete(files)
    let facts = [year, duration > 0 && formatDuration(duration), watched?.finished && (item.type === 'audiobook' ? 'Listened' : 'Watched')].filter(
      Boolean,
    )
    // The chapter the user is in, for the chapter list.
    let currentChapter = started ? book.chapters.findLastIndex((chapter) => chapter.start <= watched!.position) : -1

    return (
      <Document title={item.title} nav={navForCrumbs(crumbs)} crumbs={crumbs} live={['queue']}>
        {!item.reviewed && (
          <p class="note">
            This file is new. It shows up in the browse pages once it's imported in <a href={reviewHref}>Manage › New files</a>.
          </p>
        )}
        {session ? (
          <div class="book-page">
            <div class="book-main">
            <section class="hero">
              <Cover title={item.title} shape={shapeFor(item.type)} imageId={cover?.id} large />
              <div class="hero-text">
                <span class="eyebrow">{eyebrows[item.type]}</span>
                <h1>{item.title}</h1>
                {episode?.show && (
                  <p>
                    {episodeCode(episode.season, episode.episode)} of{' '}
                    <a href={routes.showPages.show.href({ showId: episode.show.id })}>{episode.show.title}</a>
                  </p>
                )}
                {video?.channel && (
                  <p>
                    From <a href={routes.youtubePages.channel.href({ channelId: video.channel.id })}>{video.channel.title}</a>
                    {video.playlists.length > 0 && (
                      <span>
                        {' '}
                        · in{' '}
                        {video.playlists.map(({ playlist }, i) => (
                          <span key={playlist.id}>
                            {i > 0 && ', '}
                            <a href={routes.youtubePages.playlist.href({ playlistId: playlist.id })}>{playlist.title}</a>
                          </span>
                        ))}
                      </span>
                    )}
                  </p>
                )}
                {(data.author || data.narrator) && (
                  <p>
                    {data.author && `By ${data.author}`}
                    {data.author && data.narrator && ', '}
                    {data.narrator && `read by ${data.narrator}`}
                  </p>
                )}
                {facts.length > 0 && <p class="muted">{facts.join(' · ')}</p>}
                <ExtrasLine extras={extras} sectionHref={data.movieSection === 'anime' ? routes.anime.href() : routes.movies.href()} />
                {started && duration > 0 && !session && <ProgressBar fraction={watched!.position / duration} label={timeLeft(watched!.position, duration)} />}

                <div class="actions">
                  {!session && <ReadyStatus itemId={item.id} files={files} direct={data.direct} watched={watched} />}
                  {prepared?.small && <QualityPick fullLabel={prepared.fullLabel} />}
                  {(data.direct || files.some((file) => file.process_status === 'done')) && <PhoneDownload itemId={item.id} userId={userId} />}
                  <a href={editHref} class="button quiet big">
                    Edit
                  </a>
                  <MoreMenu label="More: remove from TMS">
                    {!data.direct && files.length > 0 && files.every((file) => file.process_status === 'done') && files.some((file) => file.status === 'ok') && (
                      <a href={routes.items.deleteOriginal.index.href({ itemId: item.id })}>Delete the original…</a>
                    )}
                    <a href={routes.items.remove.index.href({ itemId: item.id })}>Remove from TMS…</a>
                  </MoreMenu>
                </div>

                {files.some((file) => file.status === 'missing') && (
                  <p class="notice">
                    <strong>The original file wasn't found in the last scan.</strong>
                    {files.some((file) => file.process_status === 'done') ? ' The prepared copy still plays.' : ''}
                  </p>
                )}
                {item.description && <p class="description">{item.description}</p>}
                <TrackCards data={data} prepared={prepared} />

                <details class="file-details">
                  <summary>File details</summary>
                  {files.map((file) => (
                    <p key={file.id}>
                      {data.library ? `${data.library.root_path}/` : ''}
                      {file.relative_path}
                      {file.status === 'missing' && <strong> (missing)</strong>}
                      <br />
                      {[
                        formatSize(file.size),
                        summarizeTracks(file.tracks),
                        data.direct ? null : processingLabel(file, job?.fileId === file.id ? job.progress : null),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  ))}
                </details>
              </div>
            </section>
              <section class="book-player" aria-label="Player">
                <NowPlaying session={session} autoplay={autoplay ?? false} />
              </section>
            </div>
            {session.chapters.length > 1 && (
              <section class="book-chapters" aria-labelledby="chapters-title">
                <h2 id="chapters-title">Chapters</h2>
                <p class="muted">
                  {session.chapters.length} chapters · click one to jump there
                </p>
                <ChapterList session={session} />
              </section>
            )}
          </div>
        ) : (
          <section class="hero">
            <Cover title={item.title} shape={shapeFor(item.type)} imageId={cover?.id} large />
            <div class="hero-text">
              <span class="eyebrow">{eyebrows[item.type]}</span>
              <h1>{item.title}</h1>
              {episode?.show && (
                <p>
                  {episodeCode(episode.season, episode.episode)} of{' '}
                  <a href={routes.showPages.show.href({ showId: episode.show.id })}>{episode.show.title}</a>
                </p>
              )}
              {video?.channel && (
                <p>
                  From <a href={routes.youtubePages.channel.href({ channelId: video.channel.id })}>{video.channel.title}</a>
                  {video.playlists.length > 0 && (
                    <span>
                      {' '}
                      · in{' '}
                      {video.playlists.map(({ playlist }, i) => (
                        <span key={playlist.id}>
                          {i > 0 && ', '}
                          <a href={routes.youtubePages.playlist.href({ playlistId: playlist.id })}>{playlist.title}</a>
                        </span>
                      ))}
                    </span>
                  )}
                </p>
              )}
              {(data.author || data.narrator) && (
                <p>
                  {data.author && `By ${data.author}`}
                  {data.author && data.narrator && ', '}
                  {data.narrator && `read by ${data.narrator}`}
                </p>
              )}
              {facts.length > 0 && <p class="muted">{facts.join(' · ')}</p>}
              <ExtrasLine extras={extras} sectionHref={data.movieSection === 'anime' ? routes.anime.href() : routes.movies.href()} />
              {started && duration > 0 && !session && <ProgressBar fraction={watched!.position / duration} label={timeLeft(watched!.position, duration)} />}

              <div class="actions">
                {!session && <ReadyStatus itemId={item.id} files={files} direct={data.direct} watched={watched} />}
                {prepared?.small && <QualityPick fullLabel={prepared.fullLabel} />}
                {(data.direct || files.some((file) => file.process_status === 'done')) && <PhoneDownload itemId={item.id} userId={userId} />}
                <a href={editHref} class="button quiet big">
                  Edit
                </a>
                <MoreMenu label="More: remove from TMS">
                  {!data.direct && files.length > 0 && files.every((file) => file.process_status === 'done') && files.some((file) => file.status === 'ok') && (
                    <a href={routes.items.deleteOriginal.index.href({ itemId: item.id })}>Delete the original…</a>
                  )}
                  <a href={routes.items.remove.index.href({ itemId: item.id })}>Remove from TMS…</a>
                </MoreMenu>
              </div>

              {incomplete && (
                <p class="notice">
                  <strong>{incomplete}</strong> The original may be damaged or not fully downloaded; replace it with a whole one.
                </p>
              )}
              {files.some((file) => file.status === 'missing') && (
                <p class="notice">
                  <strong>The original file wasn't found in the last scan.</strong>
                  {files.some((file) => file.process_status === 'done') ? ' The prepared copy still plays.' : ''}
                </p>
              )}
              {item.description && <p class="description">{item.description}</p>}
              <TrackCards data={data} prepared={prepared} />

              <details class="file-details">
                <summary>File details</summary>
                {files.map((file) => (
                  <p key={file.id}>
                    {data.library ? `${data.library.root_path}/` : ''}
                    {file.relative_path}
                    {file.status === 'missing' && <strong> (missing)</strong>}
                    <br />
                    {[
                      formatSize(file.size),
                      summarizeTracks(file.tracks),
                      data.direct ? null : processingLabel(file, job?.fileId === file.id ? job.progress : null),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                ))}
              </details>
            </div>
          </section>
        )}

        {(neighbours.previous || neighbours.next) && (
          <div class="actions">
            {neighbours.previous && (
              <a href={routes.items.show.href({ itemId: neighbours.previous.id })} class="button quiet">
                ← Previous: {neighbours.previous.title}
              </a>
            )}
            {neighbours.next && (
              <a href={routes.items.show.href({ itemId: neighbours.next.id })} class="button quiet">
                Next: {neighbours.next.title} →
              </a>
            )}
          </div>
        )}

        {gallery.length > 0 && (
          <div class="actions">
            {gallery.map((image) => (
              <a key={image.id} href={routes.images.show.href({ imageId: image.id, size: 'large' })}>
                <img src={routes.images.show.href({ imageId: image.id, size: 'small' })} alt="" style="height: 120px" />
              </a>
            ))}
          </div>
        )}

        {!session && book.chapters.length > 0 && (
          <div>
            <h2>Chapters</h2>
            <p class="muted">
              {book.chapters.length} chapters · {formatDuration(book.duration)}
            </p>
            <ol class="rows">
              {book.chapters.map((chapter, i) => {
                let done = i < currentChapter || !!watched?.finished
                let current = i === currentChapter
                return (
                  <li key={String(i)} class={current ? 'row current' : done ? 'row dim' : 'row'}>
                    <span class="row-num" style={current ? 'color: var(--accent)' : undefined}>
                      {i + 1}
                    </span>
                    <span class="row-main">
                      {data.direct ? (
                        <a href={`${routes.watch.show.href({ itemId: item.id })}?t=${Math.floor(chapter.start) || 0.01}`}>{chapter.title}</a>
                      ) : (
                        <strong>{chapter.title}</strong>
                      )}
                      <span class="muted">{formatTime(chapter.start)}</span>
                    </span>
                    {done && (
                      <span class="status-tick" role="img" aria-label="Listened">
                        <Tick size={18} />
                      </span>
                    )}
                  </li>
                )
              })}
            </ol>
          </div>
        )}
      </Document>
    )
  }
}

export const itemPage = createAction(routes.items.show, async (context) => {
  let data = await loadItem(context.db, context.params.itemId)
  if (!data) return new Response('Item not found', { status: 404 })
  if (data.item.type === 'podcast') {
    let podcast = await podcastOfEpisode(context.db, data.item.id)
    if (podcast) return redirect(`${routes.podcastPages.show.href({ podcastId: podcast.id })}#e-${data.item.id}`, 303)
  }
  let [crumbs, watched, neighbours] = await Promise.all([
    itemCrumbs(context.db, data.item),
    loadWatched(context.db, context.user, [data.item.id]),
    loadNeighbours(context.db, data),
  ])
  let video = data.item.type === 'youtube' ? ((await loadPlacements(context.db, [data.item.id])).get(data.item.id) ?? null) : null
  let extras = data.item.type === 'movie' ? await loadExtras(context.db, { itemId: data.item.id }) : noExtras
  // ?t=seconds starts at a point (a chapter, a search hit); ?from=start starts over; ?play=1 starts playing.
  let asked = Number(context.url.searchParams.get('t'))
  let session =
    data.item.type === 'audiobook'
      ? await buildAudioSession(context.db, context.user, data.item, {
          at: Number.isFinite(asked) && asked > 0 ? asked : null,
          fromStart: context.url.searchParams.get('from') === 'start',
        })
      : null
  return context.render(
    <ItemPage
      data={data}
      crumbs={crumbs}
      watched={watched.get(data.item.id)}
      neighbours={neighbours}
      video={video}
      userId={context.user?.id ?? null}
      extras={extras}
      prepared={await loadPrepared(context.db, data)}
      session={session}
      autoplay={context.url.searchParams.get('play') === '1'}
    />,
  )
})
