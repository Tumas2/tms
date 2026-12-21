import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'


// Manage › Export and Manage › Import.

export function formatSize(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB`
  return `${Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1e6))} MB`
}

export interface ExportRow {
  // A movie's item id, or a show's collection id.
  id: string
  title: string
  sub: string
  itemIds: string[]
  sizes: { prepared: number; original: number; sdr: number }
}

type Videos = 'prepared' | 'originals' | 'both'

interface ExportJob {
  status: 'copying' | 'done' | 'failed' | 'stopped'
  drive: string
  bytesTotal: number
  bytesDone: number
  current: string | null
  done: string[]
  items: number
  error: string | null
}

function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0
}

function rowBytes(row: ExportRow, videos: Videos, sdr: boolean): number {
  let prepared = row.sizes.prepared + (sdr ? row.sizes.sdr : 0)
  return videos === 'prepared' ? prepared : videos === 'originals' ? row.sizes.original : prepared + row.sizes.original
}

function minutesLeft(done: number, total: number, startedAt: number): string {
  let elapsed = (Date.now() - startedAt) / 1000
  if (done <= 0 || elapsed < 5) return ''
  let left = Math.round(((total - done) / (done / elapsed)) / 60)
  return left <= 1 ? 'about a minute left' : `about ${left} minutes left`
}

const VIDEO_CHOICES: { value: Videos; label: string; note: string }[] = [
  { value: 'prepared', label: 'Prepared copies', note: 'Ready to play at once. The smallest.' },
  { value: 'originals', label: 'Originals', note: 'The other TMS prepares them its own way.' },
  { value: 'both', label: 'Both', note: 'The most space; a backup too.' },
]

export const ExportPicker = clientEntry(
  import.meta.url,
  function ExportPicker(
    handle: Handle<{
      movies: ExportRow[]
      shows: ExportRow[]
      drives: { path: string; name: string; free: number }[]
      onDrive: Record<string, string[]>
      status: (ExportJob & { startedAt: number }) | null
    }>,
  ) {
    let tab: 'movies' | 'shows' = 'movies'
    let search = ''
    let picked = new Set<string>()
    let lastIndex: number | null = null
    let videos: Videos = 'prepared'
    let sdr = true
    let drive = handle.props.drives[0]?.path ?? ''
    let job = handle.props.status
    let problem: string | null = null
    let starting = false
    let polling: ReturnType<typeof setTimeout> | null = null

    let key = (kind: 'movies' | 'shows', row: ExportRow) => `${kind}:${row.id}`
    let visible = () => {
      let words = search.trim().toLowerCase()
      return handle.props[tab].filter((row) => !words || row.title.toLowerCase().includes(words))
    }

    async function poll() {
      let next = (await fetch('/api/export/status', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => null)) as (ExportJob & { startedAt: number }) | null
      if (next) job = next
      handle.update()
      if (job?.status === 'copying') polling = setTimeout(() => void poll(), 1500)
    }
    if (typeof window !== 'undefined' && job?.status === 'copying') setTimeout(() => void poll(), 0)
    handle.signal.addEventListener('abort', () => polling && clearTimeout(polling))

    async function start() {
      let rows = [...handle.props.movies.map((r) => ['movies', r] as const), ...handle.props.shows.map((r) => ['shows', r] as const)]
      let itemIds = rows.filter(([kind, row]) => picked.has(key(kind, row))).flatMap(([, row]) => row.itemIds)
      starting = true
      problem = null
      handle.update()
      let response = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds, videos, sdr, drive }),
      }).catch(() => null)
      starting = false
      let answer = (await response?.json().catch(() => null)) as { error?: string } | null
      if (!response?.ok) {
        problem = answer?.error ?? 'It didn’t start.'
        handle.update()
        return
      }
      job = answer as ExportJob & { startedAt: number }
      handle.update()
      void poll()
    }

    function toggle(row: ExportRow, index: number, shift: boolean) {
      let rows = visible()
      let on = !picked.has(key(tab, row))
      let range = shift && lastIndex !== null ? rows.slice(Math.min(lastIndex, index), Math.max(lastIndex, index) + 1) : [row]
      for (let r of range) on ? picked.add(key(tab, r)) : picked.delete(key(tab, r))
      lastIndex = index
      handle.update()
    }

    return () => {
      let { drives, onDrive } = handle.props
      let driveName = drives.find((d) => d.path === (job?.drive ?? drive))?.name ?? 'the drive'
      if (job && job.status === 'copying') {
        return (
          <section class="form-card" aria-labelledby="export-copying">
            <h2 id="export-copying">Copying to {driveName}</h2>
            <p style="display: flex; justify-content: space-between; margin: 0 0 8px">
              <strong>{percent(job.bytesDone, job.bytesTotal)} %</strong>
              <span class="muted">
                {formatSize(job.bytesDone)} of {formatSize(job.bytesTotal)} {minutesLeft(job.bytesDone, job.bytesTotal, job.startedAt) && `· ${minutesLeft(job.bytesDone, job.bytesTotal, job.startedAt)}`}
              </span>
            </p>
            <span class="progress-bar">
              <span style={`width: ${percent(job.bytesDone, job.bytesTotal)}%`} />
            </span>
            <p class="muted">
              {job.done.length} of {job.items} done{job.current ? ` · now: ${job.current}` : ''}. You can leave this page; it carries on. Don't unplug
              the drive until it says it's safe.
            </p>
            <button type="button" mix={on('click', () => void fetch('/api/export/stop', { method: 'POST' }).then(() => poll()))}>
              Stop
            </button>
          </section>
        )
      }

      let rows = visible()
      let all = [...handle.props.movies.map((r) => ['movies', r] as const), ...handle.props.shows.map((r) => ['shows', r] as const)]
      let chosen = all.filter(([kind, row]) => picked.has(key(kind, row)))
      let bytes = chosen.reduce((sum, [, row]) => sum + rowBytes(row, videos, sdr), 0)
      let free = drives.find((d) => d.path === drive)?.free ?? 0
      let movieCount = chosen.filter(([kind]) => kind === 'movies').length
      let showCount = chosen.filter(([kind]) => kind === 'shows').length
      let episodeCount = chosen.filter(([kind]) => kind === 'shows').reduce((sum, [, row]) => sum + row.itemIds.length, 0)
      let there = new Set(onDrive[drive] ?? [])
      let count = (kind: 'movies' | 'shows') => handle.props[kind].filter((row) => picked.has(key(kind, row))).length
      return (
        <>
          {job?.status === 'done' && (
            <div class="form-card" role="status">
              <strong>Done: safe to unplug {driveName}.</strong>
              <p class="muted" style="margin: 4px 0 0">
                {job.items} {job.items === 1 ? 'thing is' : 'things are'} on the drive. Plug it into the other TMS: it asks whether to import them.
              </p>
            </div>
          )}
          {job?.status === 'failed' && <p class="error">The export failed: {job.error}. What was copied was removed again.</p>}
          {job?.status === 'stopped' && <p class="muted">Stopped. What was copied was removed again.</p>}
          <div class="transfer-grid">
            <section aria-labelledby="export-pick">
              <h2 id="export-pick" style="margin-top: 0">1 · Pick what goes</h2>
              <nav class="segmented" aria-label="Kind">
                {(['movies', 'shows'] as const).map((kind) => (
                  <button
                    type="button"
                    aria-current={tab === kind ? 'page' : undefined}
                    mix={on('click', () => {
                      tab = kind
                      lastIndex = null
                      handle.update()
                    })}
                  >
                    {kind === 'movies' ? 'Movies' : 'Shows'} · {count(kind)} of {handle.props[kind].length}
                  </button>
                ))}
              </nav>
              <div class="actions">
                <input
                  type="search"
                  placeholder={tab === 'movies' ? 'Search movies' : 'Search shows'}
                  aria-label="Search"
                  value={search}
                  style="flex: 1 1 240px"
                  mix={on('input', (event) => {
                    search = (event.currentTarget as HTMLInputElement).value
                    lastIndex = null
                    handle.update()
                  })}
                />
                <button
                  type="button"
                  mix={on('click', () => {
                    for (let row of rows) picked.add(key(tab, row))
                    handle.update()
                  })}
                >
                  Select all {rows.length}
                </button>
                <button
                  type="button"
                  class="quiet"
                  mix={on('click', () => {
                    for (let row of rows) picked.delete(key(tab, row))
                    handle.update()
                  })}
                >
                  Clear
                </button>
              </div>
              <p class="muted" style="margin: 0 0 8px; font-size: 14px">Shift-click picks everything between two.</p>
              <ul class="rows transfer-rows">
                {rows.map((row, index) => {
                  let on_ = picked.has(key(tab, row))
                  let onIt = row.itemIds.every((id) => there.has(id))
                  return (
                    <li key={row.id} class="row">
                      <label class="check-line" style="flex: 1; margin: 0">
                        <input
                          type="checkbox"
                          checked={on_}
                          mix={on('click', (event) => {
                            event.preventDefault()
                            toggle(row, index, (event as MouseEvent).shiftKey)
                          })}
                        />
                        <span class="row-main">
                          <strong>{row.title}</strong>
                          <span class="muted">
                            {row.sub}
                            {onIt && ' · on the drive already'}
                          </span>
                        </span>
                      </label>
                      <span class="row-side">{formatSize(rowBytes(row, videos, sdr))}</span>
                    </li>
                  )
                })}
              </ul>
            </section>

            <aside class="form-card transfer-side" aria-labelledby="export-how">
              <h2 id="export-how">2 · How</h2>
              <h3>The videos</h3>
              <div role="radiogroup" aria-label="The videos" class="transfer-choices">
                {VIDEO_CHOICES.map((choice) => (
                  <label class="check-line">
                    <input
                      type="radio"
                      name="videos"
                      checked={videos === choice.value}
                      mix={on('change', () => {
                        videos = choice.value
                        handle.update()
                      })}
                    />
                    <span>
                      <strong>{choice.label}</strong>
                      <br />
                      <span class="muted">{choice.note}</span>
                    </span>
                  </label>
                ))}
              </div>
              {videos !== 'originals' && (
                <label class="check-line">
                  <input
                    type="checkbox"
                    checked={sdr}
                    mix={on('change', (event) => {
                      sdr = (event.currentTarget as HTMLInputElement).checked
                      handle.update()
                    })}
                  />
                  SDR copies too, where there are some
                </label>
              )}
              <p class="muted" style="font-size: 14px">Info and pictures always go. Watch history, playlists and game saves: later.</p>
              <h3>To</h3>
              {drives.length === 0 ? (
                <p class="muted">No USB drive found. Plug one in, then reload this page.</p>
              ) : (
                <select
                  aria-label="Drive"
                  mix={on('change', (event) => {
                    drive = (event.currentTarget as HTMLSelectElement).value
                    handle.update()
                  })}
                >
                  {drives.map((d) => (
                    <option value={d.path} selected={d.path === drive}>
                      {d.name} · {formatSize(d.free)} free
                    </option>
                  ))}
                </select>
              )}
              <p style="margin: 16px 0 4px; display: flex; justify-content: space-between; gap: 12px">
                <span class="muted">
                  {movieCount} {movieCount === 1 ? 'movie' : 'movies'}, {showCount} {showCount === 1 ? 'show' : 'shows'}
                  {showCount > 0 && ` (${episodeCount} episodes)`}
                </span>
                <strong>{formatSize(bytes)}</strong>
              </p>
              {drive && bytes > 0 && (bytes < free ? <p class="muted" style="margin: 0">Fits, with {formatSize(free - bytes)} to spare.</p> : <p class="error">Doesn't fit: {formatSize(free)} free.</p>)}
              {problem && <p class="error">{problem}</p>}
              <button
                type="button"
                class="primary"
                style="width: 100%; margin-top: 12px"
                disabled={starting || chosen.length === 0 || !drive || bytes >= free}
                mix={on('click', () => void start())}
              >
                {starting ? 'Starting…' : 'Export to the drive'}
              </button>
            </aside>
          </div>
        </>
      )
    }
  },
)

// --- Manage › Import ---

export interface FoundExport {
  id: string
  folder: string
  drive: string
  driveName: string
  from: string
  createdAt: number
  videos: Videos
  items: { id: string; type: 'movie' | 'episode'; title: string; kind: string; bytes: number; here: boolean }[]
  imported: boolean
}

export type Places = Record<string, { id: string; name: string; path: string; free: number }[]>

interface ImportJob {
  exportId: string
  status: 'copying' | 'done' | 'failed' | 'stopped'
  bytesTotal: number
  bytesDone: number
  current: string | null
  done: string[]
  skipped: number
  items: number
  startedAt: number
  error: string | null
}

export const KIND_LABELS: Record<string, string> = { movies: 'Movies', shows: 'Shows', anime: 'Anime' }

export function exportDate(time: number): string {
  return new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
}

export const ImportPicker = clientEntry(
  import.meta.url,
  function ImportPicker(handle: Handle<{ found: FoundExport[]; places: Places; status: ImportJob | null }>) {
    let chosen = handle.props.found.find((e) => !e.imported)?.id ?? handle.props.found[0]?.id ?? null
    let picked = new Set<string>()
    let to: Record<string, string> = {}
    let tab = ''
    let job = handle.props.status
    let problem: string | null = null
    let polling: ReturnType<typeof setTimeout> | null = null

    function choose(id: string) {
      chosen = id
      let found = handle.props.found.find((e) => e.id === id)
      picked = new Set(found?.items.filter((item) => !item.here).map((item) => item.id) ?? [])
      to = {}
      for (let item of found?.items ?? []) to[item.kind] ??= handle.props.places[item.kind]?.[0]?.id ?? 'drive'
      tab = found?.items[0]?.kind ?? ''
    }
    if (chosen) choose(chosen)

    async function poll() {
      job = (await fetch('/api/import/status', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => job)) as ImportJob | null
      handle.update()
      if (job?.status === 'copying') polling = setTimeout(() => void poll(), 1500)
    }
    if (typeof window !== 'undefined' && job?.status === 'copying') setTimeout(() => void poll(), 0)
    handle.signal.addEventListener('abort', () => polling && clearTimeout(polling))

    async function start() {
      problem = null
      let response = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exportId: chosen, itemIds: [...picked], to }),
      }).catch(() => null)
      let answer = (await response?.json().catch(() => null)) as (ImportJob & { error?: string }) | null
      if (!response?.ok) {
        problem = answer?.error ?? 'It didn’t start.'
        handle.update()
        return
      }
      job = answer
      handle.update()
      void poll()
    }

    return () => {
      let { found, places } = handle.props
      if (job?.status === 'copying') {
        return (
          <section class="form-card" aria-labelledby="importing">
            <h2 id="importing">Importing from the drive</h2>
            <span class="progress-bar">
              <span style={`width: ${percent(job.bytesDone, job.bytesTotal)}%`} />
            </span>
            <p class="muted">
              {percent(job.bytesDone, job.bytesTotal)} % · {job.done.length} of {job.items} in{job.current ? ` · now: ${job.current}` : ''}. Each one
              can be watched as soon as it's in.
            </p>
            <button type="button" mix={on('click', () => void fetch('/api/import/stop', { method: 'POST' }).then(() => poll()))}>
              Stop
            </button>
          </section>
        )
      }
      let current = found.find((e) => e.id === chosen)
      let kinds = [...new Set(current?.items.map((item) => item.kind) ?? [])]
      let items = current?.items.filter((item) => item.kind === tab) ?? []
      let chosenItems = current?.items.filter((item) => picked.has(item.id)) ?? []
      let bytes = chosenItems.reduce((sum, item) => sum + item.bytes, 0)
      return (
        <>
          {job?.status === 'done' && (
            <div class="form-card" role="status">
              <strong>
                {job.done.length} imported{job.skipped > 0 ? `, ${job.skipped} here already (skipped)` : ''}.
              </strong>
              <p class="muted" style="margin: 4px 0 0">You can unplug the drive, unless something was kept on it.</p>
            </div>
          )}
          {job?.status === 'failed' && <p class="error">The import stopped: {job.error}</p>}
          <h2 style="margin-top: 0">On the drives plugged in</h2>
          {found.length === 0 && <p class="muted">No exports found. Plug in a drive with one (Manage › Export makes them), then reload this page.</p>}
          <ul class="rows">
            {found.map((e) => (
              <li key={e.id} class="row" style={e.id === chosen ? 'box-shadow: inset 0 0 0 2px var(--accent)' : undefined}>
                <span class="row-main">
                  <strong>
                    From {e.from}, {exportDate(e.createdAt)}
                  </strong>
                  <span class="muted">
                    {e.driveName} · {e.items.length} {e.items.length === 1 ? 'thing' : 'things'} · {formatSize(e.items.reduce((s, i) => s + i.bytes, 0))} ·{' '}
                    {e.videos === 'prepared' ? 'prepared copies' : e.videos === 'originals' ? 'originals' : 'originals and prepared copies'}
                  </span>
                </span>
                <span class="row-side">
                  <span class="badge">{e.imported ? 'Imported' : 'Not imported'}</span>
                  {e.id !== chosen && (
                    <button
                      type="button"
                      class="quiet"
                      mix={on('click', () => {
                        choose(e.id)
                        handle.update()
                      })}
                    >
                      Open
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {current && (
            <div class="transfer-grid">
              <section aria-labelledby="import-pick">
                <h2 id="import-pick" style="margin-top: 0">Pick what to import</h2>
                <nav class="segmented" aria-label="Kind">
                  {kinds.map((kind) => (
                    <button
                      type="button"
                      aria-current={tab === kind ? 'page' : undefined}
                      mix={on('click', () => {
                        tab = kind
                        handle.update()
                      })}
                    >
                      {KIND_LABELS[kind] ?? kind} · {current!.items.filter((i) => i.kind === kind && picked.has(i.id)).length} of{' '}
                      {current!.items.filter((i) => i.kind === kind).length}
                    </button>
                  ))}
                </nav>
                <ul class="rows transfer-rows">
                  {items.map((item) => (
                    <li key={item.id} class="row" style={item.here ? 'opacity: 0.55' : undefined}>
                      <label class="check-line" style="flex: 1; margin: 0">
                        <input
                          type="checkbox"
                          disabled={item.here}
                          checked={picked.has(item.id)}
                          mix={on('change', (event) => {
                            if ((event.currentTarget as HTMLInputElement).checked) picked.add(item.id)
                            else picked.delete(item.id)
                            handle.update()
                          })}
                        />
                        <span class="row-main">
                          <strong>{item.title}</strong>
                          {item.here && <span class="muted">here already</span>}
                        </span>
                      </label>
                      <span class="row-side">{formatSize(item.bytes)}</span>
                    </li>
                  ))}
                </ul>
              </section>
              <aside class="form-card transfer-side" aria-labelledby="import-where">
                <h2 id="import-where">Where they go</h2>
                {kinds.map((kind) => (
                  <label style="display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px">
                    <span class="muted">{KIND_LABELS[kind] ?? kind}</span>
                    <select
                      mix={on('change', (event) => {
                        to[kind] = (event.currentTarget as HTMLSelectElement).value
                        handle.update()
                      })}
                    >
                      {(places[kind] ?? []).map((place) => (
                        <option value={place.id} selected={to[kind] === place.id}>
                          {place.name} · {formatSize(place.free)} free
                        </option>
                      ))}
                      <option value="drive" selected={to[kind] === 'drive'}>
                        Keep on the drive ({current!.driveName})
                      </option>
                    </select>
                  </label>
                ))}
                {Object.values(to).includes('drive') && <p class="muted" style="font-size: 14px">Kept on the drive: they play only while it's plugged in.</p>}
                <p style="display: flex; justify-content: space-between">
                  <span class="muted">{chosenItems.length} picked</span>
                  <strong>{formatSize(bytes)}</strong>
                </p>
                {problem && <p class="error">{problem}</p>}
                <button type="button" class="primary" style="width: 100%" disabled={chosenItems.length === 0} mix={on('click', () => void start())}>
                  Import {chosenItems.length}
                </button>
              </aside>
            </div>
          )}
        </>
      )
    }
  },
)
