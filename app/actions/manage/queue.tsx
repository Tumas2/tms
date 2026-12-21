import type { Handle } from 'remix/component'
import type { Database } from 'remix/data-table'

import { fileItem, fileTracks } from '../../data/relations.ts'
import { extraVersions, libraries, mediaFiles, mediaItems, sdrVersions, smallVersions } from '../../data/tables.ts'
import type { CopyVersion, ExtraPurpose, MediaFile, MediaItem, SmallVersion, Track } from '../../data/tables.ts'
import { getCurrentJob, isPaused } from '../../media/queue.ts'
import { routes } from '../../routes.ts'
import { LiveBar, LiveEta, LiveProgress } from '../../ui/public/live.tsx'
import * as fs from 'node:fs'
import * as path from 'node:path'

import { scaleAbove1080p, videoFormat } from '../../data/settings.ts'
import { describeWork, fittedSize, preparedFormat } from '../../media/process.ts'
import type { VideoFormat } from '../../media/process.ts'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document, ManageTabs } from '../document.tsx'

type Row = MediaFile & { item: MediaItem | null; tracks: Track[] }
// A 720p version, with its file's item: for a download, or a copy for a library that keeps both; or an SDR copy of an
// HDR or 10-bit video (source 'sdr', its library keeps them); or a copy for an export (source 'extra').
type SmallRow = Omit<SmallVersion, 'source'> & { source: SmallVersion['source'] | 'sdr' | 'extra'; extra?: { version: CopyVersion; purpose: ExtraPurpose }; item: MediaItem | null }

const COPY_NAMES: Record<CopyVersion, string> = { '1080p': '1080p', '720p': '720p', sdr: '1080p SDR', '720p-sdr': '720p SDR' }

function goesFirst(row: SmallRow): boolean {
  return row.source === 'download' || row.source === 'extra'
}

// What a 720p job is, by why it exists.
function smallLabel(row: SmallRow): string {
  if (row.extra) return `${COPY_NAMES[row.extra.version]}, for ${row.extra.purpose === 'export' ? 'an export' : 'a download'} (deleted from here after)`
  return row.source === 'sdr' ? 'SDR copy (for TV boxes)' : row.source === 'library' ? '720p copy (its library keeps both)' : '720p, for a download'
}

function removeHref(row: SmallRow): string {
  if (row.extra) return routes.manage.removeExtra.href({ fileId: row.file_id, ...row.extra })
  return row.source === 'sdr' ? routes.manage.removeSdr.href({ fileId: row.file_id }) : routes.manage.removeSmall.href({ fileId: row.file_id })
}

function retryHref(row: SmallRow): string {
  return row.source === 'sdr' ? routes.manage.retrySdr.href({ fileId: row.file_id }) : routes.manage.retrySmall.href({ fileId: row.file_id })
}

export interface QueueData {
  processing: Row[]
  queued: Row[]
  failed: Row[]
  progress: number | null
  startedAt: number | null
  paused: boolean
  // The "Scale 4K down" setting, and how many files above 1080p are already prepared at full size.
  scaleDown: boolean
  fullSizeDone: number
  // The "Prepare videos as" setting (H.264 or HEVC), and the prepared files in the other format (Prepare all again).
  format: VideoFormat
  otherFormat: string[]
  // Libraries that keep HDR and 10-bit videos as SDR only (their videos get converted).
  sdrLibraries: string[]
  // 720p versions: for downloads, and copies for libraries that keep both.
  small: { processing: SmallRow[]; queued: SmallRow[]; failed: SmallRow[] }
}

async function loadSmall(db: Database, status: 'processing' | 'queued' | 'failed'): Promise<SmallRow[]> {
  let rows: (Omit<SmallRow, 'item'>)[] = [
    ...(await db.findMany(smallVersions, { where: { status }, orderBy: ['queued_at', 'asc'] })),
    ...(await db.findMany(sdrVersions, { where: { status }, orderBy: ['queued_at', 'asc'] })).map((row) => ({ ...row, source: 'sdr' as const })),
    // A failed one isn't listed: the export says so, and goes on without it.
    ...(status === 'failed' ? [] : await db.findMany(extraVersions, { where: { status }, orderBy: ['queued_at', 'asc'] })).map((row) => ({ ...row, source: 'extra' as const, extra: { version: row.version, purpose: row.purpose } })),
  ]
  let result: SmallRow[] = []
  for (let row of rows) {
    let file = await db.find(mediaFiles, row.file_id)
    result.push({ ...row, item: file ? await db.find(mediaItems, file.item_id) : null })
  }
  return result
}

// Prepared files whose video isn't in the format they'd be prepared in now (from their playlist's codec), for
// "Prepare all again": only those preparing again would change (H.264 copied in HEVC mode is fine; HDR stays HEVC).
export function preparedInOtherFormat(done: (MediaFile & { tracks: Track[] })[], format: VideoFormat, sdrLibraries: string[] = []): string[] {
  return done.flatMap((file) => {
    let video = file.tracks.find((track) => track.kind === 'video' && track.selected)
    if (!video || !file.output_dir) return []
    let master = ''
    try {
      master = fs.readFileSync(path.join(file.output_dir, 'master.m3u8'), 'utf8')
    } catch {
      return []
    }
    let now = master.includes('avc1') ? 'h264' : master.includes('hvc1') || master.includes('hev1') ? 'hevc' : null
    return now && now !== preparedFormat(video, format, false, sdrLibraries.includes(file.library_id)) ? [file.id] : []
  })
}

export async function loadQueue(db: Database): Promise<QueueData> {
  let load = (status: 'processing' | 'queued' | 'failed') =>
    db.findMany(mediaFiles, {
      where: { process_status: status },
      orderBy: [
        ['process_priority', 'desc'],
        ['queued_at', 'asc'],
      ],
      with: { item: fileItem, tracks: fileTracks },
    })
  let done = await db.findMany(mediaFiles, { where: { process_status: 'done' }, with: { tracks: fileTracks } })
  let fullSizeDone = done.filter((file) => {
    let video = file.tracks.find((track) => track.kind === 'video' && track.selected)
    return video && fittedSize(video, true) && video.output_path !== null && !(file.process_error ?? '').includes('scaled down')
  }).length
  let format = await videoFormat(db)
  let sdrLibraries = (await db.findMany(libraries, { where: { colours: 'sdr' } })).map((library) => library.id)
  return {
    sdrLibraries,
    scaleDown: await scaleAbove1080p(db),
    fullSizeDone,
    format,
    otherFormat: preparedInOtherFormat(done, format, sdrLibraries),
    small: { processing: await loadSmall(db, 'processing'), queued: await loadSmall(db, 'queued'), failed: await loadSmall(db, 'failed') },
    processing: await load('processing'),
    queued: await load('queued'),
    failed: await load('failed'),
    progress: getCurrentJob()?.progress ?? null,
    startedAt: getCurrentJob()?.startedAt ?? null,
    paused: isPaused(),
  }
}

function PostButton(handle: Handle<{ href: string; label: string; class?: string; returnTo?: string }>) {
  return () => (
    <form method="post" data-rmx-reset-scroll="false" action={handle.props.href} class="inline-form">
      {handle.props.returnTo && <input type="hidden" name="return_to" value={handle.props.returnTo} />}
      <button type="submit" class={handle.props.class ?? 'quiet'}>
        {handle.props.label}
      </button>
    </form>
  )
}

function RemoveButton(handle: Handle<{ row: Row }>) {
  return () => <PostButton href={routes.manage.removeFromQueue.href({ fileId: handle.props.row.id })} label="Remove" />
}

function SmallLink(handle: Handle<{ row: SmallRow }>) {
  return () => {
    let { row } = handle.props
    return row.item ? <a href={routes.items.show.href({ itemId: row.item.id })}>{row.item.title}</a> : <strong>{row.file_id}</strong>
  }
}

function ItemLink(handle: Handle<{ row: Row }>) {
  return () => {
    let { row } = handle.props
    return row.item ? (
      <a href={routes.items.show.href({ itemId: row.item.id })}>{row.item.title}</a>
    ) : (
      <strong>{row.relative_path}</strong>
    )
  }
}

export function QueuePage(handle: Handle<{ data: QueueData }>) {
  return () => {
    let { processing, queued, failed, progress, startedAt, paused, scaleDown, fullSizeDone, small, format, otherFormat, sdrLibraries } = handle.props.data
    let waiting = queued.length + small.queued.length
    let here = routes.manage.queue.href()

    return (
      <Document title="Queue" nav="manage" crumbs={[{ label: 'Manage' }]} live={['queue']}>
        <h1>Manage</h1>
        <ManageTabs active="queue" />
        <div class="page-head">
          <div>
            <h2 style="margin: 0">Queue</h2>
            <p>Files are prepared one at a time, at low priority.</p>
          </div>
          {paused ? (
            <PostButton href={routes.manage.resumeQueue.href()} label="Resume queue" class="primary" />
          ) : (
            <PostButton href={routes.manage.pauseQueue.href()} label="Pause queue" />
          )}
        </div>
        {paused ? (
          <p class="notice">
            <strong>Paused.</strong> Nothing is converted until you resume.
          </p>
        ) : (
          <p class="muted" style="font-size: 14px">
            Pausing stops the conversion that's running; it starts over when you resume. Removing a file from the queue keeps it in TMS;
            it's just not converted. "Prepare it next" on its page puts it back.
          </p>
        )}

        <form method="post" action={routes.manage.settings.href()} class="form-card setting-card">
          <fieldset class="setting-row format-choice">
            <legend>
              <strong>Prepare videos as</strong>
            </legend>
            <label>
              <input type="radio" name="video_format" value="h264" checked={format === 'h264'} />
              <span>
                <strong>H.264: plays everywhere</strong>
                <span class="muted"> · every browser and device. Files are bigger (about 1.5 to 2 times), and videos in other formats are converted.</span>
              </span>
            </label>
            <label>
              <input type="radio" name="video_format" value="hevc" checked={format === 'hevc'} />
              <span>
                <strong>HEVC: smaller files</strong>
                <span class="muted"> · better quality for the size. Some browsers can't play it (plain Chromium, some TVs); they get it converted live.</span>
              </span>
            </label>
            <span class="muted">HDR videos stay HEVC either way, so they stay HDR.</span>
          </fieldset>
          <label class="setting-row">
            <input type="checkbox" name="scale_down" value="yes" checked={scaleDown} />
            <span>
              <strong>Scale 4K down to 1080p</strong>
              <span class="muted">
                Video larger than 1080p is re-encoded at 1080p when it's prepared. Smaller files, faster to stream; HDR stays HDR. Takes
                about half as long as the film on this server. Off: 4K is kept as it is (repackaged in minutes).
              </span>
            </span>
          </label>
          <button type="submit">Save</button>
          {fullSizeDone > 0 && (
            <p class="muted" style="flex-basis: 100%; margin: 0">
              Only affects files prepared from now on. {fullSizeDone} {fullSizeDone === 1 ? 'file is' : 'files are'} already prepared above
              1080p; to scale one down, tick "Prepare the video again" on its Edit page.
            </p>
          )}
        </form>
        {otherFormat.length > 0 && (
          <form method="post" action={routes.manage.prepareAgain.href()} class="form-card setting-card">
            <p style="margin: 0; flex: 1 1 320px">
              {otherFormat.length} prepared {otherFormat.length === 1 ? 'video is' : 'videos are'} in {format === 'h264' ? 'HEVC' : 'H.264'}. The setting only
              affects videos prepared from now on; preparing them all again takes a while (from minutes to over an hour each).
            </p>
            <SubmitButton label={`Prepare ${otherFormat.length === 1 ? 'it' : `all ${otherFormat.length}`} again as ${format === 'h264' ? 'H.264' : 'HEVC'}`} pending="Adding…" class="quiet" />
          </form>
        )}

        <h3>Preparing now</h3>
        {small.processing.map((row) => (
          <div key={removeHref(row)} class="queue-now">
            <div class="row-main">
              <SmallLink row={row} />
              <span class="muted">
                {smallLabel(row)} ·{' '}
                <LiveProgress itemId={row.item?.id ?? ''} kind={row.source === 'sdr' || row.source === 'extra' ? row.source : '720p'} label={progress !== null ? `preparing ${Math.round(progress * 100)}%` : 'preparing'} /> ·{' '}
                <LiveEta itemId={row.item?.id ?? ''} progress={progress} startedAt={startedAt} />
              </span>
            </div>
            <PostButton href={removeHref(row)} label="Remove" />
            <LiveBar itemId={row.item?.id ?? ''} progress={progress} />
          </div>
        ))}
        {processing.length === 0 && small.processing.length === 0 ? (
          <p class="muted">Nothing.</p>
        ) : (
          processing.map((row) => (
            <div key={row.id} class="queue-now">
              <div class="row-main">
                <ItemLink row={row} />
                <span class="muted">
                  {describeWork(row.tracks, scaleDown, format, sdrLibraries.includes(row.library_id))} · <LiveProgress itemId={row.item_id} label={progress !== null ? `preparing ${Math.round(progress * 100)}%` : 'preparing'} />{' '}
                  · <LiveEta itemId={row.item_id} progress={progress} startedAt={startedAt} />
                </span>
              </div>
              <RemoveButton row={row} />
              <LiveBar itemId={row.item_id} progress={progress} />
            </div>
          ))
        )}

        <div class="page-head" style="margin: 32px 0 12px">
          <h3 style="margin: 0">Waiting ({waiting})</h3>
          {waiting > 0 && <PostButton href={routes.manage.clearQueue.href()} label="Remove all waiting" />}
        </div>
        {/* 720p for a download and copies for an export go first; SDR copies and a library's 720p copies come after the full versions. */}
        {small.queued.some((row) => goesFirst(row)) && (
          <ul class="rows">
            {small.queued
              .filter((row) => goesFirst(row))
              .map((row) => (
                <li key={removeHref(row)} class="row">
                  <span class="row-main">
                    <SmallLink row={row} />
                    <span class="muted">{smallLabel(row)}</span>
                  </span>
                  <span class="row-side">
                    <span class="badge accent">Next</span>
                    <PostButton href={removeHref(row)} label="Remove" />
                  </span>
                </li>
              ))}
          </ul>
        )}
        {waiting === 0 ? (
          <p class="muted">Nothing.</p>
        ) : (
          <ol class="rows">
            {queued.map((row, i) => (
              <li key={row.id} class="row">
                <span class="row-num">{i + 1}</span>
                <span class="row-main">
                  <ItemLink row={row} />
                  <span class="muted">{describeWork(row.tracks, scaleDown, format, sdrLibraries.includes(row.library_id))}</span>
                </span>
                <span class="row-side">
                  {row.process_priority > 0 && <span class="badge accent">Next</span>}
                  <RemoveButton row={row} />
                </span>
              </li>
            ))}
          </ol>
        )}
        {small.queued.some((row) => !goesFirst(row)) && (
          <details class="queue-later">
            <summary>
              Then {small.queued.filter((row) => !goesFirst(row)).length} copies: SDR copies for TV boxes, then 720p copies for libraries
              that keep both versions
            </summary>
            <ul class="rows">
              {small.queued
                .filter((row) => !goesFirst(row))
                .map((row) => (
                  <li key={removeHref(row)} class="row">
                    <span class="row-main">
                      <SmallLink row={row} />
                      <span class="muted">{smallLabel(row)}</span>
                    </span>
                    <PostButton href={removeHref(row)} label="Remove" />
                  </li>
                ))}
            </ul>
          </details>
        )}

        <h3>Failed ({failed.length + small.failed.length})</h3>
        {small.failed.length > 0 && (
          <ul class="rows">
            {small.failed.map((row) => (
              <li key={removeHref(row)} class="row">
                <span class="row-main">
                  <SmallLink row={row} />
                  <span class="muted">{smallLabel(row)}</span>
                  {row.error && (
                    <details>
                      <summary>What went wrong</summary>
                      <pre class="muted" style="white-space: pre-wrap">{row.error}</pre>
                    </details>
                  )}
                </span>
                <PostButton href={retryHref(row)} label="Try again" />
                <PostButton href={removeHref(row)} label="Remove" />
              </li>
            ))}
          </ul>
        )}
        {failed.length + small.failed.length === 0 ? (
          <p class="muted">Nothing.</p>
        ) : (
          <ul class="rows">
            {failed.map((row) => (
              <li key={row.id} class="row">
                <span class="row-main">
                  <ItemLink row={row} />
                  {row.process_error && (
                    <details>
                      <summary>What went wrong</summary>
                      <pre class="muted" style="white-space: pre-wrap">{row.process_error}</pre>
                    </details>
                  )}
                </span>
                {row.item && <PostButton href={routes.items.convert.href({ itemId: row.item.id })} label="Try again" returnTo={here} />}
              </li>
            ))}
          </ul>
        )}
      </Document>
    )
  }
}
