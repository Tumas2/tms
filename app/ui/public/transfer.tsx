import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { EXPORT_COLOURS, EXPORT_SIZES, pickVersions, VERSION_NAMES, versionBytes } from './export-versions.ts'
import type { ExportColour, ExportSize, FileBytes, FileVersions } from './export-versions.ts'

// Manage › Export and Manage › Import.

export function formatSize(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB`
  return `${Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1e6))} MB`
}

export interface ExportItemInfo {
  id: string
  files: { v: FileVersions; b: FileBytes }[]
  // A game's size: all its versions go, whatever is ticked.
  game?: number
}

export interface ExportDrive {
  path: string
  name: string
  free: number
  exports: { name: string; titles: string[]; bytes: number | null }[]
}

export interface ExportRow {
  // A movie's item id, a show's collection id, or a console.
  id: string
  title: string
  sub: string
  items: ExportItemInfo[]
  // A show's seasons, or a console's games (empty for a movie).
  seasons: { id: string; label: string; number: number; itemIds: string[] }[]
}

type Kind = 'movies' | 'shows' | 'games'
type Videos = 'prepared' | 'originals' | 'both'

interface ExportJob {
  status: 'copying' | 'done' | 'failed' | 'stopped'
  phase: 'copying' | 'making' | 'no-drive'
  making: { title: string; version: string; progress: number | null } | null
  toMake: number
  queuePaused: boolean
  drive: string
  bytesTotal: number
  bytesDone: number
  current: string | null
  done: string[]
  items: number
  error: string | null
  problems: string[]
}

function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0
}

function minutesLeft(done: number, total: number, startedAt: number): string {
  let elapsed = (Date.now() - startedAt) / 1000
  if (done <= 0 || elapsed < 5) return ''
  let left = Math.round(((total - done) / (done / elapsed)) / 60)
  return left <= 1 ? 'about a minute left' : `about ${left} minutes left`
}

interface Choice {
  sizes: ExportSize[]
  colours: ExportColour[]
  originals: boolean
  // Make the versions that are missing.
  make: boolean
}

// What one item comes to with this choice, the versions to make for it, and the ticked sizes it lacks.
function itemCost(item: ExportItemInfo, choice: Choice): { bytes: number; make: string[]; seconds: number; missing: ExportSize[]; nothing: boolean } {
  if (item.game !== undefined) return { bytes: item.game, make: [], seconds: 0, missing: [], nothing: false }
  let bytes = 0
  let missing = new Set<ExportSize>()
  let make: string[] = []
  let seconds = 0
  let taken = false
  for (let file of item.files) {
    let picked = pickVersions(file.v, choice.sizes, choice.colours.length ? choice.colours : ['hdr', 'sdr'], choice.make)
    make.push(...picked.make.map((key) => VERSION_NAMES[key]))
    seconds += picked.make.length * file.b.seconds
    bytes += versionBytes(file.b, picked.keys, picked.make) + (choice.originals ? file.b.original : 0)
    for (let size of picked.missing) missing.add(size)
    if (picked.keys.length > 0 || (choice.originals && file.b.original > 0)) taken = true
  }
  return { bytes, make, seconds, missing: [...missing], nothing: !taken }
}

const SIZE_NAMES: Record<ExportSize, string> = { full: 'full', '1080p': '1080p', '720p': '720p' }

function Problems(handle: Handle<{ list: string[] }>) {
  return () =>
    handle.props.list.length > 0 && (
      <ul class="error">
        {handle.props.list.map((problem) => (
          <li>{problem}</li>
        ))}
      </ul>
    )
}

// The exports on the drive picked, each with Delete.
function OnTheDrive(handle: Handle<{ drive: ExportDrive }>) {
  let asking: string | null = null
  let deleting = false
  let problem: string | null = null

  async function remove(name: string) {
    deleting = true
    problem = null
    handle.update()
    let response = await fetch('/api/export/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drive: handle.props.drive.path, name }),
    }).catch(() => null)
    // The page again: the free space and what's on the drive changed.
    if (response?.ok) return location.reload()
    deleting = false
    problem = ((await response?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'It wasn’t deleted.'
    handle.update()
  }

  return () => {
    let { drive } = handle.props
    if (drive.exports.length === 0) return null
    return (
      <>
        <h3>Already on it</h3>
        <ul class="rows">
          {drive.exports.map((e) => (
            <li key={e.name} class="row" style="flex-wrap: wrap">
              <span class="row-main">
                <strong>{e.titles.length === 0 ? 'Not finished' : e.titles.length <= 2 ? e.titles.join(', ') : `${e.titles[0]} and ${e.titles.length - 1} more`}</strong>
                <span class="muted">
                  {e.name}
                  {e.bytes !== null && ` · ${formatSize(e.bytes)}`}
                </span>
              </span>
              {asking === e.name ? (
                <span class="row-side">
                  <button type="button" class="primary" disabled={deleting} mix={on('click', () => void remove(e.name))}>
                    {deleting ? 'Deleting…' : 'Yes, delete it'}
                  </button>
                  <button
                    type="button"
                    class="quiet"
                    disabled={deleting}
                    mix={on('click', () => {
                      asking = null
                      handle.update()
                    })}
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  class="quiet"
                  aria-label={`Delete the export ${e.name}`}
                  mix={on('click', () => {
                    asking = e.name
                    problem = null
                    handle.update()
                  })}
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
        {problem && <p class="error">{problem}</p>}
        <p class="muted" style="font-size: 14px">Deleting one only takes it off the drive. Nothing changes on this TMS.</p>
      </>
    )
  }
}

export const ExportPicker = clientEntry(
  import.meta.url,
  function ExportPicker(
    handle: Handle<{
      movies: ExportRow[]
      shows: ExportRow[]
      games: ExportRow[]
      drives: ExportDrive[]
      onDrive: Record<string, string[]>
      status: (ExportJob & { startedAt: number }) | null
    }>,
  ) {
    let tab: Kind = handle.props.movies.length > 0 ? 'movies' : handle.props.shows.length > 0 ? 'shows' : 'games'
    let search = ''
    // Picked: "m:<item id>" for a movie, "s:<season id>" for a season of a show, or a console's game.
    let picked = new Set<string>()
    let open = new Set<string>()
    let lastIndex: number | null = null
    let choice: Choice = { sizes: ['full'], colours: ['hdr', 'sdr'], originals: false, make: false }
    let drive = handle.props.drives[0]?.path ?? ''
    let job = handle.props.status
    let problem: string | null = null
    let starting = false
    let polling: ReturnType<typeof setTimeout> | null = null

    let rowKeys = (kind: Kind, row: ExportRow) => (kind === 'movies' ? [`m:${row.id}`] : row.seasons.map((season) => `s:${season.id}`))
    let pickedItems = (kind: Kind, row: ExportRow) =>
      kind === 'movies' ? (picked.has(`m:${row.id}`) ? row.items : []) : row.items.filter((item) => row.seasons.some((season) => picked.has(`s:${season.id}`) && season.itemIds.includes(item.id)))
    let visible = () => {
      let words = search.trim().toLowerCase()
      if (!words) return handle.props[tab]
      if (tab !== 'games') return handle.props[tab].filter((row) => row.title.toLowerCase().includes(words))
      // A console by its name, or only the games found on it.
      return handle.props.games.flatMap((row) => {
        if (row.title.toLowerCase().includes(words)) return [row]
        let seasons = row.seasons.filter((game) => game.label.toLowerCase().includes(words))
        return seasons.length > 0 ? [{ ...row, seasons, items: row.items.filter((item) => seasons.some((game) => game.id === item.id)) }] : []
      })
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
      let itemIds = [
        ...handle.props.movies.flatMap((row) => pickedItems('movies', row)),
        ...handle.props.shows.flatMap((row) => pickedItems('shows', row)),
      ]
        .filter((item) => !itemCost(item, choice).nothing)
        .map((item) => item.id)
      let gameIds = handle.props.games.flatMap((row) => pickedItems('games', row)).map((item) => item.id)
      starting = true
      problem = null
      handle.update()
      let response = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds, gameIds, sizes: choice.sizes, colours: choice.colours, originals: choice.originals, make: choice.make, drive }),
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

    function setKeys(keys: string[], on: boolean) {
      for (let key of keys) on ? picked.add(key) : picked.delete(key)
    }

    function toggle(row: ExportRow, index: number, shift: boolean) {
      let rows = visible()
      let on = !rowKeys(tab, row).every((key) => picked.has(key))
      let range = shift && lastIndex !== null ? rows.slice(Math.min(lastIndex, index), Math.max(lastIndex, index) + 1) : [row]
      for (let r of range) setKeys(rowKeys(tab, r), on)
      lastIndex = index
      handle.update()
    }

    function tick<T>(list: T[], value: T, on: boolean): T[] {
      return on ? [...new Set([...list, value])] : list.filter((v) => v !== value)
    }

    return () => {
      let { drives, onDrive } = handle.props
      let driveName = drives.find((d) => d.path === (job?.drive ?? drive))?.name ?? 'the drive'
      if (job && job.status === 'copying') {
        let gone = job.phase === 'no-drive'
        // How long it takes is only known while nothing is left to make.
        let left = gone || job.making || job.toMake > 0 ? '' : minutesLeft(job.bytesDone, job.bytesTotal, job.startedAt)
        return (
          <section class="form-card" aria-labelledby="export-copying">
            <h2 id="export-copying">{gone ? 'Waiting for the drive' : `${job.making ? 'Exporting' : 'Copying'} to ${driveName}`}</h2>
            {gone && (
              <p class="error" role="status">
                The drive was disconnected. Plug it in again to continue.
              </p>
            )}
            <p style="display: flex; justify-content: space-between; margin: 0 0 8px">
              <strong>{percent(job.bytesDone, job.bytesTotal)} %</strong>
              <span class="muted">
                {formatSize(job.bytesDone)} of {job.toMake > 0 && 'about '}
                {formatSize(job.bytesTotal)} {left && `· ${left}`}
              </span>
            </p>
            <span class="progress-bar">
              <span style={`width: ${percent(job.bytesDone, job.bytesTotal)}%`} />
            </span>
            {job.making && (
              <p style="margin: 12px 0 0">
                Making the {job.making.version} version of {job.making.title}
                {job.making.progress !== null ? `: ${Math.floor(job.making.progress * 100)} %` : job.queuePaused ? '. The queue is paused: resume it in Manage › Queue.' : ': waiting for its turn in the queue'}
              </p>
            )}
            <p class="muted">
              {job.done.length} of {job.items} done{job.current && !job.making ? ` · now: ${job.current}` : ''}
              {job.toMake > 0 && ` · ${job.toMake} ${job.toMake === 1 ? 'version' : 'versions'} to make`}.{' '}
              {gone
                ? "It goes on by itself when the drive is back. Stop: what's already on the drive stays there."
                : "You can leave this page; it carries on. Don't unplug the drive until it says it's safe."}
            </p>
            <Problems list={job.problems} />
            <button type="button" mix={on('click', () => void fetch('/api/export/stop', { method: 'POST' }).then(() => poll()))}>
              Stop
            </button>
          </section>
        )
      }

      let rows = visible()
      let chosenMovies = handle.props.movies.flatMap((row) => pickedItems('movies', row))
      let chosenEpisodes = handle.props.shows.flatMap((row) => pickedItems('shows', row))
      let chosenGames = handle.props.games.flatMap((row) => pickedItems('games', row))
      let costs = [...chosenMovies, ...chosenEpisodes, ...chosenGames].map((item) => itemCost(item, choice))
      let bytes = costs.reduce((sum, c) => sum + c.bytes, 0)
      let skipped = costs.filter((c) => c.nothing).length
      let toMake = costs.reduce((sum, c) => sum + c.make.length, 0)
      let hours = costs.reduce((sum, c) => sum + c.seconds, 0) / 3600
      let free = drives.find((d) => d.path === drive)?.free ?? 0
      let showCount = handle.props.shows.filter((row) => pickedItems('shows', row).length > 0).length
      let there = new Set(onDrive[drive] ?? [])
      let count = (kind: Kind) => (kind === 'games' ? chosenGames.length : handle.props[kind].filter((row) => pickedItems(kind, row).length > 0).length)
      let total = (kind: Kind) => (kind === 'games' ? handle.props.games.reduce((sum, row) => sum + row.items.length, 0) : handle.props[kind].length)
      let nothingTicked = chosenMovies.length + chosenEpisodes.length > 0 && choice.sizes.length === 0 && !choice.originals
      let warning = (items: ExportItemInfo[]) => {
        let lacking = new Map<ExportSize, number>()
        let none = 0
        for (let item of items) {
          let c = itemCost(item, choice)
          if (c.nothing) none++
          for (let size of c.missing) lacking.set(size, (lacking.get(size) ?? 0) + 1)
        }
        if (items.length === 1) return none ? 'nothing of what’s ticked: skipped' : [...lacking.keys()].map((size) => `no ${SIZE_NAMES[size]}`).join(', ')
        let parts = [...lacking.entries()].map(([size, n]) => `${SIZE_NAMES[size]} missing for ${n}`)
        if (none) parts.push(`${none} skipped`)
        return parts.join(', ')
      }
      let making = (items: ExportItemInfo[]) => {
        let versions = items.flatMap((item) => itemCost(item, choice).make)
        if (versions.length === 0) return ''
        return items.length === 1 ? `will be made: ${versions.join(', ')}` : `${versions.length} ${versions.length === 1 ? 'version' : 'versions'} will be made`
      }
      return (
        <>
          {job?.status === 'done' && (
            <div class="form-card" role="status">
              <strong>Done: safe to unplug {driveName}.</strong>
              <p class="muted" style="margin: 4px 0 0">
                {job.done.length} {job.done.length === 1 ? 'thing is' : 'things are'} on the drive. Plug it into the other TMS: it asks whether to import them.
              </p>
              <Problems list={job.problems} />
            </div>
          )}
          {job?.status === 'failed' && (
            <div>
              <p class="error">
                The export failed: {job.error} {job.done.length > 0 && `The ${job.done.length} finished before that ${job.done.length === 1 ? 'is' : 'are'} on the drive.`}
              </p>
              <Problems list={job.problems} />
            </div>
          )}
          {job?.status === 'stopped' && <p class="muted">Stopped. {job.done.length > 0 ? `What's already on the drive stays: ${job.done.length} of ${job.items}.` : 'Nothing was finished yet.'}</p>}
          <div class="transfer-grid">
            <section aria-labelledby="export-pick">
              <h2 id="export-pick" style="margin-top: 0">1 · Pick what goes</h2>
              <nav class="segmented" aria-label="Kind">
                {(['movies', 'shows', 'games'] as const).map((kind) => (
                  <button
                    type="button"
                    aria-current={tab === kind ? 'page' : undefined}
                    mix={on('click', () => {
                      tab = kind
                      lastIndex = null
                      handle.update()
                    })}
                  >
                    {KIND_LABELS[kind]} · {count(kind)} of {total(kind)}
                  </button>
                ))}
              </nav>
              <div class="actions">
                <input
                  type="search"
                  placeholder={`Search ${tab}`}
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
                    for (let row of rows) setKeys(rowKeys(tab, row), true)
                    handle.update()
                  })}
                >
                  Select all {rows.length}
                </button>
                <button
                  type="button"
                  class="quiet"
                  mix={on('click', () => {
                    for (let row of rows) setKeys(rowKeys(tab, row), false)
                    handle.update()
                  })}
                >
                  Clear
                </button>
              </div>
              <p class="muted" style="margin: 0 0 8px; font-size: 14px">
                Shift-click picks everything between two.{tab === 'shows' && ' Open a show to pick its seasons.'}
                {tab === 'games' && ' Open a console to pick its games.'}
              </p>
              <ul class="rows transfer-rows">
                {rows.map((row, index) => {
                  let keys = rowKeys(tab, row)
                  let all = keys.every((key) => picked.has(key))
                  let some = !all && keys.some((key) => picked.has(key))
                  let items = pickedItems(tab, row)
                  let shown = items.length ? items : row.items
                  let size = shown.reduce((sum, item) => sum + itemCost(item, choice).bytes, 0)
                  let warn = warning(shown)
                  let made = making(shown)
                  let onIt = row.items.every((item) => there.has(item.id))
                  // Games found by searching are shown right away.
                  let isOpen = open.has(row.id) || (tab === 'games' && search.trim() !== '')
                  return (
                    <li key={row.id} class="row" style={row.items.every((item) => itemCost(item, choice).nothing) ? 'opacity: 0.55' : undefined}>
                      <label class="check-line" style="flex: 1; margin: 0">
                        <input
                          type="checkbox"
                          checked={all}
                          indeterminate={some}
                          mix={on('click', (event) => {
                            event.preventDefault()
                            toggle(row, index, (event as MouseEvent).shiftKey)
                          })}
                        />
                        <span class="row-main">
                          <strong>{row.title}</strong>
                          <span class="muted">
                            {tab !== 'movies' && some ? `${row.seasons.filter((s) => picked.has(`s:${s.id}`)).length} of ${row.seasons.length} ${tab === 'games' ? 'games' : 'seasons'} picked · ` : ''}
                            {row.sub}
                            {onIt && ' · on the drive already'}
                          </span>
                          {made && <span class="muted">{made}</span>}
                          {warn && <span class="muted" style="color: var(--warning, #f2b56b)">{warn}</span>}
                        </span>
                      </label>
                      <span class="row-side">
                        {made && 'about '}
                        {formatSize(size)}
                        {(tab === 'games' || (tab === 'shows' && row.seasons.length > 1)) && (
                          <button
                            type="button"
                            class="quiet"
                            aria-expanded={isOpen ? 'true' : 'false'}
                            mix={on('click', () => {
                              isOpen ? open.delete(row.id) : open.add(row.id)
                              handle.update()
                            })}
                          >
                            {tab === 'games' ? 'Games' : 'Seasons'} {isOpen ? '▴' : '▾'}
                          </button>
                        )}
                      </span>
                      {isOpen && (
                        <ul class="transfer-seasons">
                          {row.seasons.map((season) => {
                            let seasonItems = row.items.filter((item) => season.itemIds.includes(item.id))
                            let seasonWarn = warning(seasonItems)
                            let seasonMade = making(seasonItems)
                            return (
                              <li key={season.id}>
                                <label class="check-line">
                                  <input
                                    type="checkbox"
                                    checked={picked.has(`s:${season.id}`)}
                                    mix={on('change', (event) => {
                                      setKeys([`s:${season.id}`], (event.currentTarget as HTMLInputElement).checked)
                                      handle.update()
                                    })}
                                  />
                                  <span class="row-main">
                                    <span>
                                      {season.label}
                                      {tab === 'shows' && ` · ${season.itemIds.length} ${season.itemIds.length === 1 ? 'episode' : 'episodes'}`}
                                    </span>
                                    {seasonMade && <span class="muted">{seasonMade}</span>}
                                    {seasonWarn && <span class="muted" style="color: var(--warning, #f2b56b)">{seasonWarn}</span>}
                                  </span>
                                </label>
                                <span class="muted">{formatSize(seasonItems.reduce((sum, item) => sum + itemCost(item, choice).bytes, 0))}</span>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>

            <aside class="form-card transfer-side" aria-labelledby="export-how">
              <h2 id="export-how">2 · How</h2>
              <h3>Sizes</h3>
              <div class="choice-row">
                {EXPORT_SIZES.map((size) => (
                  <label class="check-line">
                    <input
                      type="checkbox"
                      checked={choice.sizes.includes(size.value)}
                      mix={on('change', (event) => {
                        choice = { ...choice, sizes: tick(choice.sizes, size.value, (event.currentTarget as HTMLInputElement).checked) }
                        handle.update()
                      })}
                    />
                    {size.label}
                  </label>
                ))}
              </div>
              <h3>Colours</h3>
              <div class="choice-row">
                {EXPORT_COLOURS.map((colour) => (
                  <label class="check-line">
                    <input
                      type="checkbox"
                      checked={choice.colours.includes(colour.value)}
                      mix={on('change', (event) => {
                        choice = { ...choice, colours: tick(choice.colours, colour.value, (event.currentTarget as HTMLInputElement).checked) }
                        handle.update()
                      })}
                    />
                    {colour.label}
                  </label>
                ))}
              </div>
              <p class="muted" style="font-size: 14px">
                {choice.make
                  ? "You get exactly what's ticked. A film that has no HDR, or is smaller than a ticked size, goes as it is."
                  : "Every ticked size that exists goes along. HDR ticked but a film only has SDR (or the other way round): it takes what's there. A missing size is marked in the list."}
              </p>
              <label class="check-line">
                <input
                  type="checkbox"
                  checked={choice.make}
                  mix={on('change', (event) => {
                    choice = { ...choice, make: (event.currentTarget as HTMLInputElement).checked }
                    handle.update()
                  })}
                />
                Make missing versions for this export
              </label>
              <p class="muted" style="font-size: 14px">
                Made on the server, copied to the drive, then deleted from the server. Versions you already have stay. This can take long: up to the
                film's own length for each version, more on a slow computer.
              </p>
              <label class="check-line">
                <input
                  type="checkbox"
                  checked={choice.originals}
                  mix={on('change', (event) => {
                    choice = { ...choice, originals: (event.currentTarget as HTMLInputElement).checked }
                    handle.update()
                  })}
                />
                The originals too
              </label>
              <p class="muted" style="font-size: 14px">Info and pictures always go. Games go with every version of them; sizes and colours are for films. Watch history,
                playlists, saved games, Switch keys and BIOS files don't go along.</p>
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
              {drives.map((d) => d.path === drive && <OnTheDrive key={d.path} drive={d} />)}
              <p style="margin: 16px 0 4px; display: flex; justify-content: space-between; gap: 12px">
                <span class="muted">
                  {chosenMovies.length} {chosenMovies.length === 1 ? 'movie' : 'movies'}, {showCount} {showCount === 1 ? 'show' : 'shows'}
                  {showCount > 0 && ` (${chosenEpisodes.length} episodes)`}, {chosenGames.length} {chosenGames.length === 1 ? 'game' : 'games'}
                  {skipped > 0 && `, ${skipped} skipped`}
                </span>
                <strong>
                  {toMake > 0 && 'about '}
                  {formatSize(bytes)}
                </strong>
              </p>
              {toMake > 0 && (
                <p class="muted" style="margin: 0 0 4px">
                  {toMake} {toMake === 1 ? 'version' : 'versions'} to make, {hours < 1 ? 'under an hour' : `${Math.round(hours)} ${Math.round(hours) === 1 ? 'hour' : 'hours'}`} of video.
                </p>
              )}
              {nothingTicked && <p class="error">Tick a size, or the originals.</p>}
              {drive && bytes > 0 && (bytes < free ? <p class="muted" style="margin: 0">Fits, with {formatSize(free - bytes)} to spare.</p> : <p class="error">Doesn't fit: {formatSize(free)} free.</p>)}
              {problem && <p class="error">{problem}</p>}
              <button
                type="button"
                class="primary"
                style="width: 100%; margin-top: 12px"
                disabled={starting || nothingTicked || costs.length === skipped || !drive || bytes >= free}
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
  items: { id: string; type: 'movie' | 'episode' | 'game'; title: string; kind: string; bytes: number; here: boolean }[]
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

export const KIND_LABELS: Record<string, string> = { movies: 'Movies', shows: 'Shows', anime: 'Anime', games: 'Games' }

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
              can be used as soon as it's in.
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
                    {e.driveName} · {e.items.length} {e.items.length === 1 ? 'thing' : 'things'} · {formatSize(e.items.reduce((s, i) => s + i.bytes, 0))}
                    {e.items.some((i) => i.type !== 'game') && ' · '}
                    {e.items.every((i) => i.type === 'game') ? '' : e.videos === 'prepared' ? 'prepared copies' : e.videos === 'originals' ? 'originals' : 'originals and prepared copies'}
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
