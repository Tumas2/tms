import { clientEntry, on } from 'remix/component'
import type { Handle, RemixNode } from 'remix/component'

import type { OfflinePack } from '../../data/offline-pack.ts'
import { Icon } from './icons.tsx'
import type { IconName } from './icons.tsx'
import { deviceWord } from './client.ts'
import { LiveDownload } from './live.tsx'

// Downloads to this device, in the TMS app (native/): the Download buttons and the Downloads page.
// The app provides window.tmsApp.downloads, on the server's pages and on its offline pages alike.
// In a normal browser the buttons show nothing and the page says it needs the app.

// What the app runs on, for the wording: "On this phone", "On this computer", "On this box".
function here(): 'phone' | 'tablet' | 'computer' | 'box' {
  return deviceWord()
}

function hereIcon(): IconName {
  let kind = here()
  return kind === 'computer' ? 'computer' : kind === 'box' ? 'box' : 'phone'
}

// 'preparing': the version is being made on the server first.
export type DownloadStatus = 'preparing' | 'queued' | 'downloading' | 'done' | 'failed'
export type Quality = 'full' | '720p' | 'sdr' | '720p-sdr'

export interface Download {
  itemId: string
  status: DownloadStatus
  quality?: Quality
  // While preparing: the server's queue status ('queued', 'processing') and progress (0 to 1).
  preparing?: { status: string; progress: number | null }
  bytesDone: number
  bytesTotal: number
  addedAt: number
  error?: string
  // The item's rows from the server (see app/data/offline-pack.ts), for titles and grouping.
  pack: OfflinePack
}

interface DownloadsApi {
  list(): Promise<Download[]>
  // list: the kept list it's downloaded for (keepList), so the app can remove it when it's taken out of the list;
  // without it, a download is the item's own. Older apps ignore it.
  start(request: { itemId: string; userId: string | null; quality?: Quality; list?: string }): Promise<void>
  // Cancels a download and removes what it got so far.
  stop(itemId: string): Promise<void>
  // deleteFromServer: also delete the item's 720p version from the server ("Also delete … from the
  // server" ticked). Away from home, the app remembers it and asks the server when it next connects.
  remove(itemId: string, options?: { deleteFromServer?: boolean }): Promise<void>
  storage(): Promise<{ used: number; free: number }>
  // The qualities the app can download; older apps only do the full version.
  qualities?: Quality[]
  // Called when anything changes; returns a function that stops listening.
  onChange?(callback: () => void): () => void
  // Lists kept on the device (background sync): the app asks /api/offline/list for their songs
  // now and then, downloads songs added and removes songs taken out. Older apps don't have these.
  keep?(request: { list: string; userId: string | null }): Promise<void>
  unkeep?(list: string): Promise<void>
  // The lists kept on this device, to show a "Keep … on this phone" switch's state.
  kept?(): Promise<string[]>
}

function downloadsApi(): DownloadsApi | null {
  if (typeof window === 'undefined') return null
  return (window as { tmsApp?: { downloads?: DownloadsApi } }).tmsApp?.downloads ?? null
}

// --- One shared copy of the list for every component on the page ---

let downloads: Download[] | null = null
let storage: { used: number; free: number } | null = null
const listeners = new Set<() => void>()
let refreshing: Promise<void> | null = null
let polling: ReturnType<typeof setTimeout> | null = null
let stopListening: (() => void) | null = null

function active(download: Download): boolean {
  return download.status === 'preparing' || download.status === 'queued' || download.status === 'downloading'
}

// How far along it is, for the bar: making the version on the server, then downloading.
function activePercent(download: Download): number {
  if (download.status === 'preparing') return Math.round((download.preparing?.progress ?? 0) * 100)
  return percent(download.bytesDone, download.bytesTotal)
}

const QUALITY_NAMES: Record<Quality, string> = { full: '', '720p': '720p', sdr: 'SDR', '720p-sdr': '720p SDR' }

// " · 720p" or " · SDR" after a download's state; nothing for the full version.
function qualityTag(quality: Quality | undefined): string {
  return quality && quality !== 'full' ? ` · ${QUALITY_NAMES[quality]}` : ''
}

// Whether the server still has the 720p version it came from (one made for the download is deleted there by itself).
function serverHasSmall(download: Download): boolean {
  return download.quality === '720p' && !download.pack.temporary
}

function activeLabel(download: Download): string {
  if (download.status === 'preparing') {
    let progress = download.preparing?.progress
    let what = download.quality === 'sdr' ? 'the SDR copy' : QUALITY_NAMES[download.quality ?? '720p']
    return download.preparing?.status === 'processing' && progress != null ? `Preparing ${what} on the server · ${Math.round(progress * 100)}%` : 'Waiting to be prepared on the server'
  }
  if (download.status === 'queued') return 'Waiting to download'
  return `Downloading · ${activePercent(download)}%`
}

// --- The versions to download: full, 720p, SDR (whatever the video has or can have) ---

interface VersionChoice {
  status: string
  size: number | null
  estimate: number
  // Made for the download and deleted from the server after; missing from older servers.
  temporary?: boolean
}

interface Sizes {
  full: number
  // "1080p HDR"; missing from older servers.
  fullLabel?: string
  small: VersionChoice | null
  // The SDR copy of an HDR or 10-bit video; missing from older servers.
  sdr?: VersionChoice | null
  // 720p in normal colours; missing from older servers.
  smallSdr?: VersionChoice | null
}

// Sizes for the Download choices, from the server (see /api/offline/sizes).
async function loadSizes(itemIds: string[]): Promise<Record<string, Sizes>> {
  try {
    let response = await fetch(`/api/offline/sizes?items=${itemIds.map(encodeURIComponent).join(',')}`, { cache: 'no-store' })
    return response.ok ? ((await response.json()) as Record<string, Sizes>) : {}
  } catch {
    return {}
  }
}

// A 720p version's size, when it's clearly smaller (a 1080p file with a low bitrate may not be).
function smallSize(sizes: Sizes, version: VersionChoice | null | undefined): number | null {
  if (!version) return null
  let bytes = version.size ?? version.estimate
  return bytes < sizes.full * 0.75 ? bytes : null
}

interface Option {
  quality: Quality
  title: string
  // Its size, summed over the items (about, when some aren't made yet); null: not shown (an SDR copy not made yet:
  // it's picked for playing on weak devices, not for its size).
  bytes: number | null
  ready: boolean
  // Some are made for this download only, and deleted from the server after.
  temporary: boolean
  note: string
}

interface Choice {
  options: Option[]
  // Which versions each item has; an item without the one picked comes in full.
  has: Record<string, Quality[]>
}

// Asks the server for sizes and works out the choices; null when there's only the full version (or the app can't
// download others).
async function loadChoice(itemIds: string[]): Promise<Choice | null> {
  let qualities = downloadsApi()?.qualities ?? []
  if (!qualities.some((q) => q !== 'full')) return null
  return choiceFor(itemIds, await loadSizes(itemIds), qualities)
}

// Every version a download (one item or a season) can come in, with what it comes to (all the options
// that are available; no recommended one). Null when there's only the full version.
function choiceFor(itemIds: string[], all: Record<string, Sizes>, qualities: Quality[]): Choice | null {
  let has: Record<string, Quality[]> = {}
  let labels = new Set<string>()
  let full = 0
  let others: (Option & { offered: boolean })[] = [
    { quality: '720p', title: '720p · smaller', note: '' },
    { quality: 'sdr', title: '1080p SDR · normal colours', note: 'Plays smoothly on weak devices.' },
    { quality: '720p-sdr', title: '720p SDR · smaller, normal colours', note: '' },
  ].map((option) => ({ ...(option as Pick<Option, 'quality' | 'title' | 'note'>), bytes: 0, ready: true, temporary: false, offered: false }))
  for (let id of itemIds) {
    let sizes = all[id]
    has[id] = ['full']
    if (!sizes) continue
    full += sizes.full
    labels.add(sizes.fullLabel ?? '')
    for (let option of others) {
      let version = option.quality === '720p' ? sizes.small : option.quality === 'sdr' ? sizes.sdr : sizes.smallSdr
      let bytes = option.quality === 'sdr' ? (version ? (version.size ?? version.estimate) : null) : smallSize(sizes, version)
      if (!version || bytes === null || !qualities.includes(option.quality)) {
        option.bytes! += sizes.full
        continue
      }
      option.offered = true
      has[id].push(option.quality)
      option.bytes! += bytes
      if (version.status !== 'done') option.ready = false
      if (version.temporary) option.temporary = true
    }
  }
  if (!others.some((option) => option.offered)) return null
  let label = labels.size === 1 ? [...labels][0] : ''
  let options: Option[] = [
    { quality: 'full', title: label ? `${label} · full quality` : 'Full quality', bytes: full, ready: true, temporary: false, note: '' },
    ...others.filter((option) => option.offered).map((option) => ({ ...option, bytes: option.quality === 'sdr' && !option.ready ? null : option.bytes })),
  ]
  return { options, has }
}

// The version an item comes in: the one picked, else the full one.
function qualityFor(choice: Choice | null, itemId: string, picked: Quality): Quality {
  return !choice || choice.has[itemId]?.includes(picked) ? picked : 'full'
}

// What Download does, and the choices with their sizes when there's more than the full version (asked each
// time), else just Download. Shown on every Download, so the plain "Download" button explains itself.
function QualitySheet(handle: Handle<{ choice: Choice | null; onPick: (quality: Quality) => void; onCancel: () => void }>) {
  return () => {
    let { choice, onPick, onCancel } = handle.props
    return (
      <div
        class="sheet-backdrop"
        mix={on('click', (event) => {
          if (event.target === event.currentTarget) onCancel()
        })}
      >
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Download">
          <h2>Download</h2>
          <p class="muted">
            Keeps a copy on this {here()}, to watch without TMS: on a trip, or anywhere away from home. It stays until you delete it.
          </p>
          {!choice && (
            <button type="button" class="choice" mix={on('click', () => onPick('full'))}>
              <Icon name={hereIcon()} size={26} />
              <span>
                <strong>Download to this {here()}</strong>
              </span>
            </button>
          )}
          {choice?.options.map((option) => (
            <button type="button" class="choice" key={option.quality} mix={on('click', () => onPick(option.quality))}>
              <Icon name={hereIcon()} size={26} />
              <span>
                <strong>{option.title}</strong>
                <span class="muted">
                  {option.ready
                    ? `${size(option.bytes ?? 0)}${option.quality === 'full' ? '' : ' · ready now'}`
                    : `${option.bytes === null ? 'Made' : `About ${size(option.bytes)} · made`} on the server first, then it downloads by itself${option.temporary ? ' and is deleted from the server' : ''}`}
                  {option.note && ` · ${option.note}`}
                </span>
              </span>
            </button>
          ))}
          <button type="button" class="quiet" mix={on('click', onCancel)}>
            Cancel
          </button>
        </div>
      </div>
    )
  }
}

function refresh(): Promise<void> {
  let api = downloadsApi()
  if (!api) return Promise.resolve()
  refreshing ??= (async () => {
    try {
      ;[downloads, storage] = await Promise.all([api.list(), api.storage()])
    } catch {
      downloads ??= []
    }
    refreshing = null
    for (let listener of listeners) listener()
    // While something downloads, ask again every second, in case the app doesn't announce progress.
    if (polling === null && listeners.size > 0 && downloads?.some(active)) {
      polling = setTimeout(() => {
        polling = null
        void refresh()
      }, 1000)
    }
  })()
  return refreshing
}

function watch(signal: AbortSignal, listener: () => void) {
  let api = downloadsApi()
  if (!api) return
  listeners.add(listener)
  signal.addEventListener('abort', () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopListening?.()
      stopListening = null
    }
  })
  if (!stopListening && api.onChange) stopListening = api.onChange(() => void refresh())
  void refresh()
}

// Why starting a download failed (e.g. "Not connected to the server"), by item, until it's tried again.
const problems = new Map<string, string>()

async function act(run: (api: DownloadsApi) => Promise<void>, itemIds: string[] = []) {
  let api = downloadsApi()
  if (!api) return
  for (let id of itemIds) problems.delete(id)
  try {
    await run(api)
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error)
    for (let id of itemIds) problems.set(id, message)
  } finally {
    await refresh()
  }
}

// What's wrong while a download is running; the app retries a lost connection by itself.
function runningNote(download: Download): string | null {
  if (!download.error) return null
  return download.error.startsWith('Retrying') ? 'Connection lost, trying again…' : download.error
}

// --- Small pieces ---

function size(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0
}

function Bar(handle: Handle<{ percent: number }>) {
  return () => (
    <span class="progress-bar">
      <span style={`width: ${handle.props.percent}%`} />
    </span>
  )
}

// On the app's offline pages (away from home).
function away(): boolean {
  return typeof window !== 'undefined' && (window as { tmsApp?: { offline?: unknown } }).tmsApp?.offline !== undefined
}

// "Delete from this phone?" and the like: asks before anything is deleted.
// `server`: an unticked box to also delete the 720p version from the server, when a 720p download is
// among what's deleted.
function Confirm(
  handle: Handle<{ title: string; text: string; action: string; server?: string; onConfirm: (alsoServer: boolean) => void; onCancel: () => void }>,
) {
  let alsoServer = false
  return () => {
    let { title, text, action, server, onConfirm, onCancel } = handle.props
    return (
      <div class="sheet-backdrop" mix={on('click', (event) => {
          if (event.target === event.currentTarget) onCancel()
        })}>
        <div class="sheet" role="alertdialog" aria-modal="true" aria-label={title}>
          <h2>{title}</h2>
          <p class="muted">{text}</p>
          {server && (
            <label class="setting-row">
              <input
                type="checkbox"
                mix={on('change', (event) => {
                  alsoServer = (event.currentTarget as HTMLInputElement).checked
                })}
              />
              <span>
                <strong>{server}</strong>
                <span class="muted">
                  The full version stays.{away() ? ` The ${here()} does it the next time it connects to your server.` : ''}
                </span>
              </span>
            </label>
          )}
          <div class="sheet-buttons">
            <button type="button" class="quiet" mix={on('click', onCancel)}>
              Cancel
            </button>
            <button type="button" class="primary" mix={on('click', () => onConfirm(alsoServer))}>
              {action}
            </button>
          </div>
        </div>
      </div>
    )
  }
}

// --- "Download" on an item's page (to this phone, computer or box) ---

export const PhoneDownload = clientEntry(
  import.meta.url,
  function PhoneDownload(handle: Handle<{ itemId: string; userId: string | null }>) {
    let confirming = false
    // The open sheet: with the 720p choice, or 'plain' (just Download).
    let choosing: Choice | 'plain' | null = null
    watch(handle.signal, () => handle.update())

    return () => {
      let { itemId, userId } = handle.props
      if (!downloadsApi() || downloads === null) return null
      let download = downloads.find((d) => d.itemId === itemId)
      let start = (quality: Quality) => void act((api) => api.start({ itemId, userId, quality }), [itemId])
      // Explains, and asks full or 720p when a smaller version is worth it.
      let begin = async () => {
        choosing = (await loadChoice([itemId])) ?? 'plain'
        handle.update()
      }
      let problem = problems.get(itemId)

      if (!download) {
        return (
          <span class="download-state">
            <button type="button" class="button quiet big" mix={on('click', () => void begin())}>
              <Icon name="offline" />
              Download
            </button>
            {problem && <span class="error">{problem}</span>}
            {choosing && (
              <QualitySheet
                choice={choosing === 'plain' ? null : choosing}
                onCancel={() => {
                  choosing = null
                  handle.update()
                }}
                onPick={(quality) => {
                  let choice = choosing === 'plain' ? null : choosing
                  choosing = null
                  start(qualityFor(choice, itemId, quality))
                }}
              />
            )}
          </span>
        )
      }
      if (active(download)) {
        let done = activePercent(download)
        return (
          <span class="download-state">
            <span class="download-progress">
              <strong>{activeLabel(download)}</strong>
              <Bar percent={done} />
              {runningNote(download) && <span class="muted">{runningNote(download)}</span>}
            </span>
            <button type="button" class="icon-action" aria-label="Stop downloading" title="Stop downloading" mix={on('click', () => void act((api) => api.stop(itemId)))}>
              <Icon name="close" />
            </button>
          </span>
        )
      }
      if (download.status === 'failed') {
        return (
          <span class="download-state">
            <span class="error">Download failed{download.error ? `: ${download.error}` : ''}</span>
            <button type="button" class="quiet" mix={on('click', () => start(download.quality ?? 'full'))}>
              Try again
            </button>
          </span>
        )
      }
      return (
        <span class="download-state">
          <span class="on-device">
            <Icon name="check" />
            On this {here()}{qualityTag(download.quality)}
          </span>
          <button
            type="button"
            class="quiet"
            mix={on('click', () => {
              confirming = true
              handle.update()
            })}
          >
            Delete from {here()}
          </button>
          {confirming && (
            <Confirm
              title={`Delete from this ${here()}?`}
              text={serverHasSmall(download) ? `Frees ${size(download.bytesTotal)}.` : `Frees ${size(download.bytesTotal)}. It stays on your server.`}
              server={serverHasSmall(download) ? 'Also delete the 720p version from the server' : undefined}
              action="Delete"
              onCancel={() => {
                confirming = false
                handle.update()
              }}
              onConfirm={(alsoServer) => {
                confirming = false
                void act((api) => api.remove(itemId, alsoServer ? { deleteFromServer: true } : undefined))
              }}
            />
          )}
        </span>
      )
    }
  },
)

// --- "On phone" on covers and in lists, across the pages ---

// What's on this phone for an item (or how its download is going), or for a show, channel or
// podcast (collectionId) how many of its items. null when nothing, in a browser, or away from home,
// where everything shown is on the phone anyway.
function onPhone(itemId: string | undefined, collectionId: string | undefined): { label: string; short: string } | null {
  if (!downloadsApi() || downloads === null || away()) return null
  let download = itemId ? downloads.find((d) => d.itemId === itemId) : undefined
  if (download && download.status !== 'failed') {
    if (download.status === 'done') return { label: `On ${here()}${qualityTag(download.quality)}`, short: '' }
    let label = download.status === 'preparing' ? `Preparing ${QUALITY_NAMES[download.quality ?? '720p']}` : download.status === 'queued' ? 'Waiting to download' : `Downloading ${activePercent(download)}%`
    return { label, short: download.status === 'downloading' ? `${activePercent(download)}%` : '…' }
  }
  if (!collectionId) return null
  let count = downloads.filter((d) => d.status === 'done' && d.pack.rows.collection?.some((row) => row.id === collectionId)).length
  return count > 0 ? { label: `${count} on ${here()}`, short: String(count) } : null
}

// In a line of text: " · [phone] On phone" after an episode's details.
export const PhoneBadge = clientEntry(
  import.meta.url,
  function PhoneBadge(handle: Handle<{ itemId?: string; collectionId?: string; separator?: boolean }>) {
    watch(handle.signal, () => handle.update())

    return () => {
      let state = onPhone(handle.props.itemId, handle.props.collectionId)
      if (!state) return null
      return (
        <>
          {handle.props.separator && ' · '}
          <span class="phone-badge">
            <Icon name={hereIcon()} size={14} />
            {state.label}
          </span>
        </>
      )
    }
  },
)

// On a cover: a phone in the corner, with how many (a show) or how far (downloading).
export const PhoneMark = clientEntry(
  import.meta.url,
  function PhoneMark(handle: Handle<{ itemId?: string; collectionId?: string }>) {
    watch(handle.signal, () => handle.update())

    return () => {
      let state = onPhone(handle.props.itemId, handle.props.collectionId)
      if (!state) return null
      return (
        <span class="cover-phone" role="img" aria-label={state.label} title={state.label}>
          <Icon name={hereIcon()} size={14} />
          {state.short && <span>{state.short}</span>}
        </span>
      )
    }
  },
)

// --- A whole season (or any list of items) at once, on a show's page ---

export const PhoneDownloadAll = clientEntry(
  import.meta.url,
  function PhoneDownloadAll(
    handle: Handle<{
      itemIds: string[]
      userId: string | null
      what: string
      // What one of them is called ('episode' by default; music uses 'song').
      unit?: 'episode' | 'song'
      // A playlist kept in step: once any of it is on the device, songs added to it later
      // download by themselves when the page is opened at home.
      keep?: boolean
      // Its list ('playlist:<id>'): the app keeps it in step in the background too (keep/unkeep), when it can.
      keepList?: string
    }>,
  ) {
    let confirming = false
    let kept = false
    let choosing: Choice | 'plain' | null = null
    watch(handle.signal, () => handle.update())

    return () => {
      let { itemIds, userId, what, unit = 'episode', keep, keepList } = handle.props
      if (!downloadsApi() || downloads === null || itemIds.length === 0) return null
      let mine = downloads.filter((d) => itemIds.includes(d.itemId))
      let done = mine.filter((d) => d.status === 'done')
      let running = mine.filter(active)
      let missing = itemIds.filter((id) => !mine.some((d) => d.itemId === id && d.status !== 'failed'))
      let startMissing = (quality: Quality, choice: Choice | null) =>
        void act(async (api) => {
          if (keepList) await api.keep?.({ list: keepList, userId })
          for (let itemId of missing) await api.start({ itemId, userId, quality: qualityFor(choice, itemId, quality), list: keepList })
        }, missing)
      // One question for the whole season: full or 720p (items without a smaller version come in full).
      let begin = async () => {
        choosing = (await loadChoice(missing)) ?? 'plain'
        handle.update()
      }
      let sheet = choosing && (
        <QualitySheet
          choice={choosing === 'plain' ? null : choosing}
          onCancel={() => {
            choosing = null
            handle.update()
          }}
          onPick={(quality) => {
            let choice = choosing === 'plain' ? null : choosing
            choosing = null
            startMissing(quality, choice)
          }}
        />
      )
      let problem = itemIds.map((id) => problems.get(id)).find(Boolean)
      let away = typeof window !== 'undefined' && Boolean((window as { tmsApp?: { offline?: unknown } }).tmsApp?.offline)
      if (keep && !kept && !away && done.length > 0 && running.length === 0) {
        kept = true
        // A playlist downloaded before the app kept lists itself: tell it now.
        if (keepList) queueMicrotask(() => void downloadsApi()?.keep?.({ list: keepList, userId }).catch(() => {}))
        if (missing.length > 0) queueMicrotask(() => startMissing('full', null))
      }
      let bytes = done.reduce((sum, d) => sum + d.bytesTotal, 0)
      let small = done.some(serverHasSmall)

      let deleteButton = done.length > 0 && (
        <button
          type="button"
          class="quiet"
          mix={on('click', () => {
            confirming = true
            handle.update()
          })}
        >
          Delete from {here()}
        </button>
      )
      let confirm = confirming && (
        <Confirm
          title={`Delete this ${what} from this ${here()}?`}
          text={`${done.length} ${done.length === 1 ? unit : `${unit}s`}, frees ${size(bytes)}.${small ? '' : ' They stay on your server.'}`}
          server={small ? 'Also delete their 720p versions from the server' : undefined}
          action="Delete"
          onCancel={() => {
            confirming = false
            handle.update()
          }}
          onConfirm={(alsoServer) => {
            confirming = false
            void act(async (api) => {
              if (keepList) await api.unkeep?.(keepList)
              for (let d of done) await api.remove(d.itemId, alsoServer && serverHasSmall(d) ? { deleteFromServer: true } : undefined)
            })
          }}
        />
      )

      if (running.length > 0) {
        let all = [...running, ...done]
        let preparing = running.filter((d) => d.status === 'preparing')
        let share =
          preparing.length === running.length
            ? Math.round((preparing.reduce((sum, d) => sum + (d.preparing?.progress ?? 0), 0) / preparing.length) * 100)
            : percent(
                all.reduce((sum, d) => sum + d.bytesDone, 0),
                all.reduce((sum, d) => sum + d.bytesTotal, 0),
              )
        let label =
          preparing.length === running.length
            ? `Preparing on the server · ${done.length} of ${done.length + running.length} on this ${here()}`
            : `Downloading ${done.length + 1} of ${done.length + running.length} · ${share}%`
        return (
          <span class="download-state">
            <span class="download-progress">
              <strong>{label}</strong>
              <Bar percent={share} />
              {running.map(runningNote).find(Boolean) && <span class="muted">{running.map(runningNote).find(Boolean)}</span>}
            </span>
            <button
              type="button"
              class="icon-action"
              aria-label="Stop downloading"
              title="Stop downloading"
              mix={on('click', () => void act(async (api) => {
                for (let d of running) await api.stop(d.itemId)
              }))}
            >
              <Icon name="close" />
            </button>
          </span>
        )
      }
      if (missing.length === 0) {
        return (
          <span class="download-state">
            <span class="on-device">
              <Icon name="check" />
              {what[0].toUpperCase() + what.slice(1)} on this {here()}
            </span>
            {deleteButton}
            {confirm}
          </span>
        )
      }
      return (
        <span class="download-state">
          <button type="button" class="button quiet" mix={on('click', () => void begin())}>
            <Icon name="offline" />
            {done.length > 0 ? `Download the other ${missing.length}` : `Download ${what}`}
          </button>
          {problem && <span class="error">{problem}</span>}
          {deleteButton}
          {confirm}
          {sheet}
        </span>
      )
    }
  },
)

// --- A podcast episode's Download button: to this phone, or kept on the server ---

interface ServerDownload {
  status: 'none' | 'queued' | 'downloading' | 'done' | 'failed'
  downloadHref: string
  deleteHref: string
  // Where to come back to after the server's form.
  back: string
}

function ServerForm(handle: Handle<{ href: string; back: string; label: string; class?: string; children?: RemixNode }>) {
  return () => (
    <form method="post" data-rmx-reset-scroll="false" action={handle.props.href} class="inline-form">
      <input type="hidden" name="return_to" value={handle.props.back} />
      <button type="submit" class={handle.props.class ?? 'icon-action'} aria-label={handle.props.label} title={handle.props.label}>
        {handle.props.children ?? handle.props.label}
      </button>
    </form>
  )
}

// Without the app: the server download as before (icon; "…" waiting; % while downloading; a tick
// with Delete download behind it).
function ServerCell(handle: Handle<{ itemId: string; server: ServerDownload }>) {
  return () => {
    let { itemId, server } = handle.props
    switch (server.status) {
      case 'done':
        return (
          <details class="more-menu tick-menu">
            <summary class="button" aria-label="Downloaded" title="Downloaded">
              <Icon name="check" />
            </summary>
            <div class="more-menu-list tick-menu-list">
              <ServerForm href={server.deleteHref} back={server.back} label="Delete download" class="" />
            </div>
          </details>
        )
      case 'queued':
        return (
          <span class="icon-action row-length" role="img" aria-label="Waiting to download" title="Waiting to download">
            …
          </span>
        )
      case 'downloading':
        return (
          <span class="row-length">
            <LiveDownload itemId={itemId} label="Downloading…" />
          </span>
        )
      case 'failed':
        return <ServerForm href={server.downloadHref} back={server.back} label="Download failed, try again" class="quiet">Try again</ServerForm>
      default:
        return (
          <ServerForm href={server.downloadHref} back={server.back} label="Download">
            <Icon name="offline" />
          </ServerForm>
        )
    }
  }
}

export const EpisodeDownload = clientEntry(
  import.meta.url,
  function EpisodeDownload(handle: Handle<{ itemId: string; userId: string | null; server: ServerDownload }>) {
    let choosing = false
    let confirming = false
    watch(handle.signal, () => handle.update())
    let close = () => {
      choosing = false
      confirming = false
      handle.update()
    }

    return () => {
      let { itemId, userId, server } = handle.props
      if (!downloadsApi() || downloads === null) return <ServerCell itemId={itemId} server={server} />
      let download = downloads.find((d) => d.itemId === itemId)
      let onPhone = download?.status === 'done'
      let label = onPhone ? `On this ${here()}` : download && active(download) ? `Downloading to ${here()}` : 'Download'

      let phoneChoice: RemixNode
      if (!download || download.status === 'failed') {
        phoneChoice = (
          <button type="button" class="choice" mix={on('click', () => void act((api) => api.start({ itemId, userId }), [itemId]))}>
            <Icon name={hereIcon()} size={26} />
            <span>
              <strong>To this {here()}</strong>
              <span class={problems.get(itemId) ? 'error' : 'muted'}>
                {problems.get(itemId) ?? (download?.status === 'failed' ? `Failed${download.error ? `: ${download.error}` : ''}. Try again` : 'Listen away from home')}
              </span>
            </span>
          </button>
        )
      } else if (active(download)) {
        let done = percent(download.bytesDone, download.bytesTotal)
        phoneChoice = (
          <div class="choice">
            <Icon name={hereIcon()} size={26} />
            <span class="download-progress">
              <strong>To this {here()} · {download.status === 'queued' ? 'waiting' : `${done}%`}</strong>
              <Bar percent={done} />
            </span>
            <button type="button" class="icon-action" aria-label="Stop downloading" mix={on('click', () => void act((api) => api.stop(itemId)))}>
              <Icon name="close" />
            </button>
          </div>
        )
      } else {
        phoneChoice = (
          <div class="choice">
            <Icon name={hereIcon()} size={26} />
            <span>
              <strong>On this {here()}</strong>
              <span class="muted">{size(download.bytesTotal)}</span>
            </span>
            <button
              type="button"
              class="quiet"
              mix={on('click', () => {
                confirming = true
                handle.update()
              })}
            >
              Delete
            </button>
          </div>
        )
      }

      let serverText: Record<ServerDownload['status'], string> = {
        none: 'Stays even if the feed stops working',
        queued: 'Waiting to download on the server',
        downloading: 'Downloading on the server…',
        done: 'On the server',
        failed: 'The server couldn’t download it',
      }
      let serverChoice = (
        <div class="choice">
          <Icon name="server" size={26} />
          <span>
            <strong>Keep on the server</strong>
            <span class="muted">{serverText[server.status]}</span>
          </span>
          {(server.status === 'none' || server.status === 'failed') && (
            <ServerForm href={server.downloadHref} back={server.back} label={server.status === 'failed' ? 'Try again' : 'Download'} class="quiet" />
          )}
          {server.status === 'done' && <ServerForm href={server.deleteHref} back={server.back} label="Delete" class="quiet" />}
        </div>
      )

      return (
        <span>
          <button
            type="button"
            class={onPhone || server.status === 'done' ? 'icon-action on' : 'icon-action'}
            aria-label={label}
            title={label}
            mix={on('click', () => {
              choosing = true
              handle.update()
            })}
          >
            <Icon name={onPhone ? hereIcon() : 'offline'} />
          </button>
          {choosing && !confirming && (
            <div class="sheet-backdrop" mix={on('click', (event) => {
                if (event.target === event.currentTarget) close()
              })}>
              <div class="sheet" role="dialog" aria-modal="true" aria-label="Download">
                <h2>Download</h2>
                {phoneChoice}
                {serverChoice}
                <button type="button" class="quiet" mix={on('click', close)}>
                  Close
                </button>
              </div>
            </div>
          )}
          {confirming && download && (
            <Confirm
              title={`Delete from this ${here()}?`}
              text={`Frees ${size(download.bytesTotal)}. ${server.status === 'done' ? 'It stays on your server.' : 'You can still play it from the podcast while you’re online.'}`}
              action="Delete"
              onCancel={close}
              onConfirm={() => {
                close()
                void act((api) => api.remove(itemId))
              }}
            />
          )}
        </span>
      )
    }
  },
)

// --- The Downloads page: what's on this device, one row per show, podcast, channel, movie or book ---

type Row = Record<string, unknown>

interface Group {
  key: string
  title: string
  kind: string
  href: string
  cover: string | null
  items: Download[]
  bytes: number
  newest: number
  watched: number
}

function first(rows: Row[] | undefined, test: (row: Row) => boolean = () => true): Row | undefined {
  return rows?.find(test)
}

function itemOf(download: Download): Row {
  return first(download.pack.rows.media_item) ?? { id: download.itemId, title: download.itemId, type: 'movie' }
}

function finished(download: Download): boolean {
  return Boolean(first(download.pack.rows.progress, (row) => row.item_id === download.itemId)?.finished)
}

function groupOf(download: Download): Omit<Group, 'items' | 'bytes' | 'newest' | 'watched'> {
  let rows = download.pack.rows
  // Songs: all in one Music group.
  let song = first(rows.song)
  if (song) return { key: 'music', title: 'Music', kind: 'Music', href: '/music', cover: song.cover ? `/music/covers/${song.cover}` : null }
  let item = itemOf(download)
  let collection = (type: string) => first(rows.collection, (row) => row.type === type)
  let coverOf = (owner: 'item_id' | 'collection_id', id: string) => {
    let image = first(rows.image, (row) => row[owner] === id && row.kind === 'cover')
    return image ? `/images/${image.id}/small` : null
  }
  let kinds: Record<string, [string, string, (id: string) => string]> = {
    episode: ['show', 'Show', (id) => `/show/${id}`],
    podcast: ['podcast', 'Podcast', (id) => `/podcast/${id}`],
    youtube: ['channel', 'YouTube', (id) => `/channel/${id}`],
  }
  let kind = kinds[String(item.type)]
  let parent = kind ? collection(kind[0]) : undefined
  if (kind && parent) {
    let id = String(parent.id)
    let art = kind[0] === 'podcast' ? (first(rows.podcast)?.image_url as string | null | undefined) ?? null : coverOf('collection_id', id)
    return { key: id, title: String(parent.title), kind: kind[1], href: kind[2](id), cover: art }
  }
  let id = String(item.id)
  return { key: id, title: String(item.title), kind: item.type === 'audiobook' ? 'Audiobook' : 'Movie', href: `/items/${id}`, cover: coverOf('item_id', id) }
}

function itemLabel(download: Download): string {
  let song = first(download.pack.rows.song)
  if (song) return [song.title, song.artist].filter(Boolean).join(' · ')
  let item = itemOf(download)
  let episode = first(download.pack.rows.episode_info)
  let code = episode ? [episode.season != null && `S${episode.season}`, episode.episode != null && `E${episode.episode}`].filter(Boolean).join(' · ') : ''
  return code ? `${code} · ${item.title}` : String(item.title)
}

function groupSummary(group: Group): string {
  let count = group.items.length
  let parts =
    group.kind === 'Movie' || group.kind === 'Audiobook'
      ? [group.kind, group.watched === count ? (group.kind === 'Audiobook' ? 'listened' : 'watched') : null]
      : [
          group.kind,
          `${count} ${group.kind === 'Show' ? (count === 1 ? 'episode' : 'episodes') : group.kind === 'Music' ? (count === 1 ? 'song' : 'songs') : count === 1 ? 'item' : 'items'}`,
          group.watched > 0 ? `${group.watched} ${group.kind === 'Podcast' ? 'played' : 'watched'}` : null,
        ]
  return parts.filter(Boolean).join(' · ')
}

type Sort = 'biggest' | 'newest' | 'watched'
const SORT_KEY = 'tms-downloads-sort'

function savedSort(): Sort {
  try {
    let saved = localStorage.getItem(SORT_KEY)
    return saved === 'newest' || saved === 'watched' ? saved : 'biggest'
  } catch {
    return 'biggest'
  }
}

function groupsOf(list: Download[], sort: Sort): Group[] {
  let groups = new Map<string, Group>()
  for (let download of list) {
    let base = groupOf(download)
    let group = groups.get(base.key) ?? { ...base, items: [], bytes: 0, newest: 0, watched: 0 }
    group.items.push(download)
    group.bytes += download.bytesTotal
    group.newest = Math.max(group.newest, download.addedAt)
    if (finished(download)) group.watched++
    groups.set(base.key, group)
  }
  let order: Record<Sort, (a: Group, b: Group) => number> = {
    biggest: (a, b) => b.bytes - a.bytes,
    newest: (a, b) => b.newest - a.newest,
    // Most watched first: what's done with, ready to delete.
    watched: (a, b) => b.watched / b.items.length - a.watched / a.items.length || b.bytes - a.bytes,
  }
  for (let group of groups.values()) group.items.sort((a, b) => itemLabel(a).localeCompare(itemLabel(b), undefined, { numeric: true }))
  return [...groups.values()].sort(order[sort])
}

function Thumb(handle: Handle<{ title: string; src: string | null }>) {
  return () => (
    <span class="row-thumb download-thumb">
      {handle.props.src ? <img src={handle.props.src} alt="" loading="lazy" /> : <span class="download-thumb-blank">{handle.props.title.slice(0, 1)}</span>}
    </span>
  )
}

// The Downloads page's "Delete … from this device?": with the server tick box when any is 720p.
function ConfirmDelete(handle: Handle<{ title: string; text: string; items: Download[]; onCancel: () => void; onDone: () => void }>) {
  return () => {
    let { title, text, items, onCancel, onDone } = handle.props
    let small = items.filter(serverHasSmall)
    let one = items.length === 1
    return (
      <Confirm
        title={title}
        text={small.length > 0 ? text : `${text} ${one ? 'It stays' : 'They stay'} on your server.`}
        server={small.length === 0 ? undefined : small.length === 1 ? 'Also delete the 720p version from the server' : 'Also delete their 720p versions from the server'}
        action="Delete"
        onCancel={onCancel}
        onConfirm={(alsoServer) => {
          onDone()
          void act(async (api) => {
            for (let d of items) await api.remove(d.itemId, alsoServer && serverHasSmall(d) ? { deleteFromServer: true } : undefined)
          })
        }}
      />
    )
  }
}

export const DownloadsPage = clientEntry(import.meta.url, function DownloadsPage(handle: Handle) {
  let sort: Sort = typeof window === 'undefined' ? 'biggest' : savedSort()
  let open = new Set<string>()
  let confirming: { title: string; text: string; items: Download[] } | null = null
  // The first draw is the same on the server and in the browser (an empty box), so the page takes
  // over cleanly; what's in it depends on the app, known only in the browser.
  let shown = false
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      shown = true
      handle.update()
    }, 0)
  }
  watch(handle.signal, () => handle.update())
  let setSort = (next: Sort) => {
    sort = next
    try {
      localStorage.setItem(SORT_KEY, next)
    } catch {}
    handle.update()
  }

  return () => {
    if (!shown) return <div class="downloads" />
    if (!downloadsApi()) {
      return (
        <div class="downloads">
          <p class="muted">
            Downloads to this device work in the TMS app: use Download on a movie, an episode, a book or a podcast episode, and it plays here
            when you're away from home.
          </p>
        </div>
      )
    }
    if (downloads === null) {
      return (
        <div class="downloads">
          <p class="muted">Loading…</p>
        </div>
      )
    }

    let running = downloads.filter(active)
    let failed = downloads.filter((d) => d.status === 'failed')
    let groups = groupsOf(
      downloads.filter((d) => d.status === 'done'),
      sort,
    )
    let used = storage?.used ?? downloads.reduce((sum, d) => sum + d.bytesDone, 0)
    let free = storage?.free ?? null

    return (
      <div class="downloads">
        <div class="storage">
          {free !== null && <Bar percent={percent(used, used + free)} />}
          <span class="muted">
            {size(used)} used by TMS{free !== null ? ` · ${size(free)} free on this device` : ''}
          </span>
        </div>

        {running.length > 0 && (
          <section aria-label="Downloading">
            <h2>Downloading</h2>
            <ol class="rows">
              {running.map((download) => {
                let done = activePercent(download)
                return (
                  <li key={download.itemId} class="row">
                    <span class="row-main">
                      <strong>{itemLabel(download)}</strong>
                      <span class="muted">
                        {download.status === 'downloading' ? `${done}% of ${size(download.bytesTotal)}` : activeLabel(download)}
                        {runningNote(download) ? ` · ${runningNote(download)}` : ''}
                      </span>
                      <Bar percent={done} />
                    </span>
                    <button type="button" class="icon-action" aria-label={`Stop downloading ${itemLabel(download)}`} mix={on('click', () => void act((api) => api.stop(download.itemId)))}>
                      <Icon name="close" />
                    </button>
                  </li>
                )
              })}
            </ol>
          </section>
        )}

        {failed.length > 0 && (
          <section aria-label="Failed">
            <h2>Didn't download</h2>
            <ol class="rows">
              {failed.map((download) => (
                <li key={download.itemId} class="row">
                  <span class="row-main">
                    <strong>{itemLabel(download)}</strong>
                    <span class="error">{problems.get(download.itemId) ?? download.error ?? 'Failed'}</span>
                  </span>
                  <button
                    type="button"
                    class="quiet"
                    mix={on('click', () => void act((api) => api.start({ itemId: download.itemId, userId: download.pack.userId }), [download.itemId]))}
                  >
                    Try again
                  </button>
                  <button type="button" class="icon-action" aria-label="Remove" mix={on('click', () => void act((api) => api.remove(download.itemId)))}>
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}

        {groups.length === 0 && running.length === 0 ? (
          <p class="muted">No videos, books or podcasts on this device yet. Use Download on a movie, an episode, a book or a podcast episode.</p>
        ) : (
          groups.length > 0 && (
            <section aria-label="On this device">
              <nav aria-label="Sort" class="segmented">
                <span class="segmented-label">Sort</span>
                {(['biggest', 'newest', 'watched'] as const).map((choice) => (
                  <button key={choice} type="button" aria-current={sort === choice ? 'true' : undefined} mix={on('click', () => setSort(choice))}>
                    {choice[0].toUpperCase() + choice.slice(1)}
                  </button>
                ))}
              </nav>
              <ol class="rows">
                {groups.map((group) => {
                  let expanded = open.has(group.key)
                  let many = group.items.length > 1
                  return (
                    <li key={group.key} class="download-group">
                      <div class="row">
                        <Thumb title={group.title} src={group.cover} />
                        <span class="row-main">
                          <a href={group.href}>{group.title}</a>
                          <span class="muted">
                            {groupSummary(group)} · {size(group.bytes)}
                          </span>
                        </span>
                        {many && (
                          <button
                            type="button"
                            class="quiet"
                            aria-expanded={expanded ? 'true' : 'false'}
                            mix={on('click', () => {
                              if (expanded) open.delete(group.key)
                              else open.add(group.key)
                              handle.update()
                            })}
                          >
                            {expanded ? 'Hide' : 'Show all'}
                          </button>
                        )}
                        <button
                          type="button"
                          class="icon-action"
                          aria-label={`Delete ${group.title} from this device`}
                          title="Delete from this device"
                          mix={on('click', () => {
                            confirming = {
                              title: `Delete ${group.title} from this device?`,
                              text: `${many ? `${group.items.length} items, frees` : 'Frees'} ${size(group.bytes)}.`,
                              items: group.items,
                            }
                            handle.update()
                          })}
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                      {expanded && (
                        <ol class="download-items">
                          {group.items.map((download) => (
                            <li key={download.itemId}>
                              <a href={`/items/${download.itemId}`}>{itemLabel(download)}</a>
                              <span class="muted">
                                {finished(download) ? 'Watched · ' : ''}
                                {download.quality && download.quality !== 'full' ? `${QUALITY_NAMES[download.quality]} · ` : ''}
                                {size(download.bytesTotal)}
                              </span>
                              <button
                                type="button"
                                class="icon-action"
                                aria-label={`Delete ${itemLabel(download)} from this device`}
                                mix={on('click', () => {
                                  confirming = {
                                    title: 'Delete from this device?',
                                    text: `${itemLabel(download)}. Frees ${size(download.bytesTotal)}.`,
                                    items: [download],
                                  }
                                  handle.update()
                                })}
                              >
                                <Icon name="trash" />
                              </button>
                            </li>
                          ))}
                        </ol>
                      )}
                    </li>
                  )
                })}
              </ol>
            </section>
          )
        )}

        {confirming && (
          <ConfirmDelete
            title={confirming.title}
            text={confirming.text}
            items={confirming.items}
            onCancel={() => {
              confirming = null
              handle.update()
            }}
            onDone={() => {
              confirming = null
            }}
          />
        )}
      </div>
    )
  }
})

// --- "Keep … on this phone": a list the app keeps in step in the background ---
// A podcast ('podcast:<id>': its new episodes) or Up next ('upnext'). In the app only, and only one that keeps lists.

export const KeepSwitch = clientEntry(
  import.meta.url,
  function KeepSwitch(handle: Handle<{ list: string; userId: string | null; label: string; hint: string }>) {
    let on_: boolean | null = null
    let busy = false
    let load = async () => {
      let api = downloadsApi()
      if (!api?.kept) return
      on_ = (await api.kept().catch(() => [] as string[])).includes(handle.props.list)
      handle.update()
    }
    void load()
    let flip = async () => {
      let api = downloadsApi()
      if (!api?.keep || !api.unkeep || busy) return
      busy = true
      handle.update()
      try {
        if (on_) await api.unkeep(handle.props.list)
        else await api.keep({ list: handle.props.list, userId: handle.props.userId })
        on_ = !on_
      } finally {
        busy = false
        handle.update()
      }
    }
    return () => {
      let api = downloadsApi()
      if (!api?.keep || !api.kept || !handle.props.userId || on_ === null) return null
      return (
        <label class="switch keep-switch" title={handle.props.hint}>
          <input type="checkbox" checked={on_} disabled={busy} mix={on('change', () => void flip())} />
          <Icon name={hereIcon()} size={16} />
          {handle.props.label.replace('{device}', here())}
        </label>
      )
    }
  },
)
