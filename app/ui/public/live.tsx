import { clientEntry } from 'remix/component'
import type { Handle } from 'remix/component'

import { subscribe } from './status.ts'

import type { Topic } from '../../media/versions.ts'

// Invisible. Refreshes the page content (no full reload) when something it watches has changed
// since the page was built, e.g. a file finished converting. `built` is the server's change
// counters at that moment (see app/media/versions.ts).
export const LiveReload = clientEntry(
  import.meta.url,
  function LiveReload(handle: Handle<{ watch: Topic[]; built: Record<Topic, number> }>) {
    let reloading = false
    subscribe(handle.signal, async (status) => {
      let { watch, built } = handle.props
      if (reloading || watch.every((topic) => status.versions[topic] === built[topic])) return
      reloading = true
      try {
        await handle.frame.reload()
      } finally {
        reloading = false
      }
    })
    return () => <span hidden />
  },
)

// "preparing 41%" while the file is being converted; otherwise the label from the server.
// kind '720p': the smaller version for downloading, on the Queue page; 'sdr': an SDR copy; 'extra': a copy for an export.
export const LiveProgress = clientEntry(import.meta.url, function LiveProgress(handle: Handle<{ itemId: string; label: string; kind?: 'full' | '720p' | 'sdr' | 'extra' }>) {
  let progress: number | null = null
  subscribe(handle.signal, (status) => {
    let current = status.queue.current
    let next = current?.kind === (handle.props.kind ?? 'full') && current.itemId === handle.props.itemId ? current.progress : null
    if (next !== progress) {
      progress = next
      handle.update()
    }
  })
  return () => <span>{progress === null ? handle.props.label : `preparing ${Math.round(progress * 100)}%`}</span>
})

// "Scanning: 120 added of 282 found" while a scan runs.
export const LiveScan = clientEntry(import.meta.url, function LiveScan(handle: Handle<{ libraryId: string; label: string }>) {
  let text: string | null = null
  subscribe(handle.signal, (status) => {
    let scan = status.scans[handle.props.libraryId]
    let next = scan?.running ? `Scanning: ${scan.added} added of ${scan.found} found` : null
    if (next !== text) {
      text = next
      handle.update()
    }
  })
  return () => <span>{text ?? handle.props.label}</span>
})

// "Downloading 37%" while an episode downloads.
export const LiveDownload = clientEntry(import.meta.url, function LiveDownload(handle: Handle<{ itemId: string; label: string }>) {
  let text: string | null = null
  subscribe(handle.signal, (status) => {
    let current = status.downloads.current
    let next =
      current?.itemId === handle.props.itemId
        ? `Downloading${current.progress === null ? '…' : ` ${Math.round(current.progress * 100)}%`}`
        : null
    if (next !== text) {
      text = next
      handle.update()
    }
  })
  return () => <span>{text ?? handle.props.label}</span>
})

// A progress bar for the file being converted; fills as the conversion runs.
export const LiveBar = clientEntry(import.meta.url, function LiveBar(handle: Handle<{ itemId: string; progress: number | null }>) {
  let progress = handle.props.progress
  subscribe(handle.signal, (status) => {
    let current = status.queue.current
    let next = current && current.itemId === handle.props.itemId ? current.progress : null
    if (next !== null && next !== progress) {
      progress = next
      handle.update()
    }
  })
  return () => (
    <span class="progress-bar">
      <span style={`width: ${((progress ?? 0) * 100).toFixed(1)}%`} />
    </span>
  )
})

// "about 18 min left" for the file being converted, from how fast it has gone so far.
export function etaLabel(progress: number | null, startedAt: number | null, now = Date.now()): string {
  if (progress === null || startedAt === null || progress < 0.02) return ''
  let left = ((now - startedAt) / progress) * (1 - progress)
  let minutes = Math.round(left / 60_000)
  if (minutes < 1) return 'less than a minute left'
  if (minutes < 60) return `about ${minutes} min left`
  return `about ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min left`
}

export const LiveEta = clientEntry(
  import.meta.url,
  function LiveEta(handle: Handle<{ itemId: string; progress: number | null; startedAt: number | null }>) {
    let text = etaLabel(handle.props.progress, handle.props.startedAt)
    subscribe(handle.signal, (status) => {
      let current = status.queue.current
      let next = current && current.itemId === handle.props.itemId ? etaLabel(current.progress, current.startedAt) : text
      if (next !== text) {
        text = next
        handle.update()
      }
    })
    return () => <span>{text}</span>
  },
)
