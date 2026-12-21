import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { tmdbImageUrl, tmdbPage } from '../../../ui/public/tmdb-links.ts'

// Manage › New files: under a new movie's title, the movie TMS thinks it is (on TMDB), and Change,
// which opens a box to search again or not use it. Picking updates the row right there, so nothing
// typed in other rows is lost. Without JavaScript, Change is a page.

// What was found for a new file, as the row shows it.
export interface SuggestionView {
  itemId: string
  status: 'found' | 'none' | 'skip'
  // A movie (else an episode of a show).
  movie: boolean
  tmdbId: number | null
  // A movie's title, or an episode's name.
  title: string | null
  year: number | null
  show: string | null
  season: number | null
  episode: number | null
  // The movie's poster or the episode's picture, on TMDB.
  poster: string | null
}

interface Result {
  id: number
  title: string
  originalTitle: string | null
  year: number | null
  overview: string
  poster: string | null
}

interface Props {
  itemId: string
  // The file's name, shown in the box.
  file: string
  suggestion: SuggestionView | null
  // 'auto': new files are looked up by themselves, so a missing one is still coming.
  online: 'auto' | 'manual'
  // The Change page: the box asks it for results and sends the choice to it.
  href: string
}

// Sent when choices change rows, so every row of the same show updates.
const CHANGED = 'tms:online-suggestions'

export const OnlineChange = clientEntry(import.meta.url, function OnlineChange(handle: Handle<Props>) {
  let suggestion = handle.props.suggestion
  let open = false
  let query = ''
  let year = ''
  let results: Result[] | null = null
  let busy: string | null = null
  let error: string | null = null

  function input(name: string): HTMLInputElement | null {
    let found = document.querySelector(`[name="${name}:${handle.props.itemId}"]`)
    return found instanceof HTMLInputElement ? found : null
  }

  // A choice was saved: this row shows it, and its boxes are filled in with it.
  function changed(views: SuggestionView[]) {
    let mine = views.find((view) => view.itemId === handle.props.itemId)
    if (!mine) return
    suggestion = mine
    if (mine.status === 'found') {
      let set = (name: string, value: string | number | null) => {
        let box = input(name)
        if (box && value !== null && value !== '') box.value = String(value)
      }
      let movieBox = input('movie')
      if (mine.movie) {
        set('title', mine.title)
        set('year', mine.year)
        if (movieBox) movieBox.checked = true
      } else {
        set('title', mine.title)
        set('show', mine.show)
        set('season', mine.season)
        set('episode', mine.episode)
        if (movieBox) movieBox.checked = false
      }
    }
    handle.update()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(CHANGED, (event) => changed((event as CustomEvent<SuggestionView[]>).detail), { signal: handle.signal })
  }

  async function search() {
    busy = 'Searching…'
    error = null
    handle.update()
    let params = new URLSearchParams({ search: 'yes', q: query, year })
    try {
      let response = await fetch(`${handle.props.href}?${params}`, { headers: { accept: 'application/json' }, cache: 'no-store' })
      let data = (await response.json()) as { query: string; year: number | null; results: Result[] | null; error?: string }
      results = data.results
      error = data.error ?? null
      query = data.query
      year = data.year === null ? '' : String(data.year)
    } catch {
      error = "Couldn't search. Is TMS running?"
    }
    busy = null
    handle.update()
  }

  async function send(body: Record<string, string>) {
    busy = 'Saving…'
    error = null
    handle.update()
    try {
      let response = await fetch(handle.props.href, { method: 'POST', headers: { accept: 'application/json' }, body: new URLSearchParams(body) })
      let data = (await response.json()) as { updated?: SuggestionView[]; error?: string }
      if (data.updated) {
        open = false
        window.dispatchEvent(new CustomEvent(CHANGED, { detail: data.updated }))
      } else {
        error = data.error ?? 'That didn’t work. Try again.'
      }
    } catch {
      error = "Couldn't save it. Is TMS running?"
    }
    busy = null
    handle.update()
  }

  function show(event: Event) {
    event.preventDefault()
    open = true
    query = ''
    year = ''
    results = null
    void search()
  }

  function close() {
    open = false
    handle.update()
  }

  // Enter searches (instead of sending the import form around the box).
  function enter(event: KeyboardEvent) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    void search()
  }

  function hint() {
    let s = suggestion
    let change = (label: string) => (
      <a href={handle.props.href} mix={on('click', (event) => show(event))}>
        {label}
      </a>
    )
    if (!s) {
      return (
        <span class="muted">
          {handle.props.online === 'auto' ? 'Looking up on TMDB… · ' : ''}
          {change('Find on TMDB')}
        </span>
      )
    }
    if (s.status !== 'found' || s.tmdbId === null) {
      return (
        <span class="muted">
          {s.status === 'skip' ? 'Online info not used' : 'Not found on TMDB'} · {change('Search')}
        </span>
      )
    }
    let label = s.movie
      ? `${s.title ?? ''}${s.year ? ` (${s.year})` : ''}`
      : `${s.show ?? ''}${s.season !== null && s.episode !== null ? ` S${s.season}E${s.episode}` : ''}`
    return (
      <>
        {s.poster ? <img src={tmdbImageUrl(s.poster, 'w92')} alt="" class={s.movie ? 'poster' : 'wide'} loading="lazy" /> : null}
        <span class="muted">
          TMDB:{' '}
          <a href={tmdbPage(s.movie ? 'movie' : 'tv', s.tmdbId)} target="_blank" rel="noreferrer">
            {label}
          </a>
          {!s.movie && s.episode !== null && !s.title && ' (episode not found)'} · {change('Change')}
        </span>
      </>
    )
  }

  function box() {
    return (
      // A native modal: shown above everything on the page (the Import bar too), Escape closes it.
      <dialog
        class="online-dialog"
        aria-label="Find on TMDB"
        mix={[
          ref((node) => (node as HTMLDialogElement).showModal()),
          on('close', () => {
            if (open) close()
          }),
          on('click', (event) => {
            // Outside the box (on the dimmed page).
            if (event.target === event.currentTarget) close()
          }),
        ]}
      >
        <div class="sheet online-sheet">
          <h2>Find on TMDB</h2>
          <p class="muted online-file">{handle.props.file}</p>
          <div class="online-search">
            <input
              aria-label="Search for"
              value={query}
              mix={[
                ref((node) => (node as HTMLInputElement).focus()),
                on('input', (event) => {
                  query = event.currentTarget.value
                  // Drawn with value={query}: without redrawing, Remix puts the old text back.
                  handle.update()
                }),
                on('keydown', (event) => enter(event)),
              ]}
            />
            <input
              aria-label="Year"
              placeholder="Year"
              size={4}
              inputMode="numeric"
              value={year}
              mix={[
                on('input', (event) => {
                  year = event.currentTarget.value
                  // Drawn with value={year}: without redrawing, Remix puts the old text back.
                  handle.update()
                }),
                on('keydown', (event) => enter(event)),
              ]}
            />
            <button type="button" mix={on('click', () => void search())}>
              Search
            </button>
          </div>
          {error && <p class="error">{error}</p>}
          {busy && <p class="muted">{busy}</p>}
          {!busy && results && results.length === 0 && !error && <p class="muted">Nothing found. Try fewer words, the original title, or no year.</p>}
          {results && results.length > 0 && (
            <ul class="online-results">
              {results.map((result) => (
                <li key={String(result.id)}>
                  {result.poster ? <img src={tmdbImageUrl(result.poster, 'w92')} alt="" loading="lazy" /> : <span class="online-no-poster" />}
                  <span class="online-result-text">
                    <strong>
                      {result.title}
                      {result.year ? ` (${result.year})` : ''}
                    </strong>
                    {result.originalTitle && <span class="muted">{result.originalTitle}</span>}
                    {result.overview && <span class="muted online-overview">{result.overview}</span>}
                  </span>
                  <button type="button" class="primary" mix={on('click', () => void send({ tmdb: String(result.id) }))}>
                    This one
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div class="online-sheet-buttons">
            <button type="button" class="quiet" mix={on('click', () => void send({ skip: 'yes' }))}>
              Don't use online info for this file
            </button>
            <button type="button" class="quiet" mix={on('click', close)}>
              Cancel
            </button>
          </div>
        </div>
      </dialog>
    )
  }

  return () => (
    <span class="online-hint">
      {hint()}
      {open && box()}
    </span>
  )
})

// The row's view of what was found (also used by the server for the page and its answers).
export function suggestionView(s: {
  item_id: string
  status: 'found' | 'none' | 'skip'
  tmdb_id: number | null
  title: string | null
  year: number | null
  show_title: string | null
  season: number | null
  episode: number | null
  poster: string | null
}): SuggestionView {
  return {
    itemId: s.item_id,
    status: s.status,
    movie: s.show_title === null && s.season === null,
    tmdbId: s.tmdb_id,
    title: s.title,
    year: s.year,
    show: s.show_title,
    season: s.season,
    episode: s.episode,
    poster: s.poster,
  }
}
