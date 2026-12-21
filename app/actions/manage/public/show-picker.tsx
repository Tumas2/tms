import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { onlineImageUrl } from '../../../ui/public/tmdb-links.ts'

// Manage › New files: picking the show an episode goes in. Only existing shows can be picked (so a
// typo can't make a second show); New show makes one first, matched online or not.
// - ShowListData: the section's shows, once per page, for every picker.
// - ShowPicker: a row's show (search as you type, recently used first, New show at the bottom).
// - NewShowButton: New show without a row.

export interface ShowChoice {
  id: string
  title: string
  // The show's cover (small), if it has one.
  image: string | null
}

type Section = 'shows' | 'anime'

interface ShowList {
  section: Section
  shows: ShowChoice[]
  // The shows used most recently, by id.
  recent: string[]
}

let list: ShowList = { section: 'shows', shows: [], recent: [] }

export const ShowListData = clientEntry(import.meta.url, function ShowListData(handle: Handle<ShowList>) {
  if (typeof window !== 'undefined') list = { ...handle.props, shows: [...handle.props.shows], recent: [...handle.props.recent] }
  return () => <span hidden />
})

// A name for comparing, like showKey on the server: lower case, no accents or punctuation.
function key(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const CREATED = 'tms:show-created'

// A show was made: every picker can pick it, and the rows whose files go by the same name get it.
function announce(show: ShowChoice, guess: string) {
  if (!list.shows.some((s) => s.id === show.id)) list.shows = [...list.shows, show].sort((a, b) => a.title.localeCompare(b.title))
  list.recent = [show.id, ...list.recent.filter((id) => id !== show.id)].slice(0, 5)
  window.dispatchEvent(new CustomEvent(CREATED, { detail: { show, guess } }))
}

function Cover(handle: Handle<{ image: string | null }>) {
  return () => (handle.props.image ? <img src={handle.props.image} alt="" class="show-picker-cover" /> : <span class="show-picker-cover" />)
}

function Chevron() {
  return () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

interface PickerProps {
  // The form field holding the picked show's id.
  name: string
  selected: ShowChoice | null
  // Why it's picked at first: it's already in it, or the name matches.
  reason: 'assigned' | 'name' | null
  // The show name guessed from the file and folder names.
  guess: string
  // The row's item, to see whether it's ticked as a movie (a movie needs no show).
  itemId?: string
  // The Fill strip: no line under it.
  compact?: boolean
}

export const ShowPicker = clientEntry(import.meta.url, function ShowPicker(handle: Handle<PickerProps>) {
  let selected = handle.props.selected
  let reason = handle.props.reason
  let open = false
  let query = ''
  let active = 0
  let creating: string | null = null
  let root: HTMLElement | null = null
  let field: HTMLInputElement | null = null

  function isMovie(): boolean {
    let box = handle.props.itemId ? document.querySelector(`[name="movie:${handle.props.itemId}"]`) : null
    return box instanceof HTMLInputElement && box.checked
  }

  function options(): ShowChoice[] {
    let wanted = key(query)
    if (!wanted) return list.recent.map((id) => list.shows.find((show) => show.id === id)).filter((show): show is ShowChoice => Boolean(show))
    let found = list.shows.filter((show) => key(show.title).includes(wanted))
    return [...found.filter((show) => key(show.title).startsWith(wanted)), ...found.filter((show) => !key(show.title).startsWith(wanted))].slice(0, 50)
  }

  function pick(show: ShowChoice | null) {
    selected = show
    reason = null
    open = false
    if (field) {
      field.value = show?.id ?? ''
      field.dispatchEvent(new Event('change', { bubbles: true }))
    }
    handle.update()
  }

  function toggle() {
    open = !open
    query = ''
    active = 0
    handle.update()
  }

  function newShow(name: string) {
    open = false
    creating = name
    handle.update()
  }

  if (typeof window !== 'undefined') {
    // Fill (for the ticked rows) sets the field and says so.
    window.addEventListener(
      CREATED,
      (event) => {
        let { show, guess } = (event as CustomEvent<{ show: ShowChoice; guess: string }>).detail
        if (!selected && !handle.props.compact && guess && key(guess) === key(handle.props.guess)) pick(show)
      },
      { signal: handle.signal },
    )
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (open && root && !root.contains(event.target as Node)) {
          open = false
          handle.update()
        }
      },
      { signal: handle.signal },
    )
  }

  function keys(event: KeyboardEvent) {
    let shown = options()
    if (event.key === 'ArrowDown') active = Math.min(active + 1, Math.max(0, shown.length - 1))
    else if (event.key === 'ArrowUp') active = Math.max(active - 1, 0)
    else if (event.key === 'Enter') {
      event.preventDefault()
      if (shown[active]) pick(shown[active])
      return
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      open = false
    } else return
    event.preventDefault()
    handle.update()
  }

  function panel() {
    let shown = options()
    let typed = query.trim()
    let newName = typed || handle.props.guess
    return (
      <div class="show-picker-panel">
        <input
          class="show-picker-search"
          aria-label="Search shows"
          placeholder="Type to search shows…"
          value={query}
          mix={[
            ref((node) => (node as HTMLInputElement).focus()),
            on('input', (event) => {
              query = event.currentTarget.value
              active = 0
              handle.update()
            }),
            on('keydown', (event) => keys(event)),
          ]}
        />
        <div role="listbox" aria-label="Shows" class="show-picker-list">
          {!typed && shown.length > 0 && <span class="show-picker-heading">Recently used</span>}
          {shown.map((show, i) => (
            <button
              type="button"
              role="option"
              aria-selected={i === active ? 'true' : 'false'}
              class="show-picker-option"
              mix={on('click', () => pick(show))}
            >
              <Cover image={show.image} />
              {show.title}
            </button>
          ))}
          {!typed && <span class="show-picker-note">Type to search all {list.shows.length} shows</span>}
          {typed && shown.length === 0 && <span class="show-picker-note">No show matches "{typed}"</span>}
          {!handle.props.compact && isMovie() && (
            <button type="button" role="option" class="show-picker-option" mix={on('click', () => pick(null))}>
              No show (a movie on its own)
            </button>
          )}
          <button type="button" class="show-picker-new" mix={on('click', () => newShow(newName))}>
            + New show{newName ? ` "${newName}"` : ''}
          </button>
        </div>
      </div>
    )
  }

  function line() {
    if (handle.props.compact) return null
    if (selected) return reason === 'name' ? <span class="show-picker-hint">Picked because the name matches</span> : null
    let guess = handle.props.guess
    return (
      <span class="show-picker-hint">
        {guess ? `No show called "${guess}" yet. ` : 'Pick a show, or '}
        <button type="button" class="link-button" mix={on('click', () => newShow(guess))}>
          {guess ? 'Create it' : 'create one'}
        </button>
      </span>
    )
  }

  return () => (
    <span class={handle.props.compact ? 'show-picker compact' : 'show-picker'} mix={ref((node) => (root = node as HTMLElement))}>
      <input
        type="hidden"
        name={handle.props.name}
        value={selected?.id ?? ''}
        mix={[
          ref((node) => (field = node as HTMLInputElement)),
          on('change', () => {
            // Set by Fill: show the show it was set to.
            let id = field?.value ?? ''
            let show = list.shows.find((s) => s.id === id) ?? null
            if (show?.id !== selected?.id) {
              selected = show
              reason = null
              handle.update()
            }
          }),
        ]}
      />
      <button type="button" class="show-picker-button" aria-haspopup="listbox" aria-expanded={open ? 'true' : 'false'} mix={on('click', toggle)}>
        {selected ? (
          <>
            <Cover image={selected.image} />
            <span class="show-picker-title">{selected.title}</span>
          </>
        ) : (
          <span class="show-picker-title muted">Pick a show…</span>
        )}
        <Chevron />
      </button>
      {open && panel()}
      {line()}
      {creating !== null && (
        <NewShowBox
          name={creating}
          guess={handle.props.guess || creating}
          onDone={(show) => {
            creating = null
            if (show) pick(show)
            else handle.update()
          }}
        />
      )}
    </span>
  )
})

export const NewShowButton = clientEntry(import.meta.url, function NewShowButton(handle: Handle) {
  let open = false
  return () => (
    <>
      <button
        type="button"
        mix={on('click', () => {
          open = true
          handle.update()
        })}
      >
        + New show
      </button>
      {open && (
        <NewShowBox
          name=""
          guess=""
          onDone={() => {
            open = false
            handle.update()
          }}
        />
      )}
    </>
  )
})

interface Result {
  id: number
  title: string
  originalTitle: string | null
  detail: string
  overview: string
  poster: string | null
}

// New show: a name, Shows or Anime, and its match online (TMDB for Shows, AniList for Anime) or none.
function NewShowBox(handle: Handle<{ name: string; guess: string; onDone: (show: ShowChoice | null) => void }>) {
  let name = handle.props.name
  let nameTyped = false
  let section: Section = list.section
  let online = true
  let query = handle.props.name
  let results: Result[] | null = null
  let source = section === 'anime' ? 'AniList' : 'TMDB'
  let picked: number | null = null
  let busy: string | null = null
  let error: string | null = null

  async function search() {
    if (!query.trim()) {
      results = []
      handle.update()
      return
    }
    busy = 'Searching…'
    error = null
    handle.update()
    try {
      let params = new URLSearchParams({ section, q: query })
      let response = await fetch(`/manage/new/shows/search?${params}`, { headers: { accept: 'application/json' }, cache: 'no-store' })
      let data = (await response.json()) as { source: string; results: Result[]; error?: string }
      source = data.source
      results = data.results
      error = data.error ?? null
      picked = results[0]?.id ?? null
      if (picked !== null && !nameTyped) name = results[0].title
    } catch {
      error = "Couldn't search. Is TMS running?"
    }
    busy = null
    handle.update()
  }

  async function create() {
    if (online && picked === null) {
      error = 'Pick the right one, or choose No online info.'
      handle.update()
      return
    }
    busy = online ? 'Making the show and getting its pictures…' : 'Making the show…'
    error = null
    handle.update()
    try {
      let body = new URLSearchParams({ name, section, guess: handle.props.guess })
      if (online && picked !== null) body.set('external_id', String(picked))
      let response = await fetch('/manage/new/shows', { method: 'POST', headers: { accept: 'application/json' }, body })
      let data = (await response.json()) as { show?: ShowChoice; error?: string }
      busy = null
      if (data.show) {
        // A show made for the other section can't go in these rows.
        if (section === list.section) announce(data.show, handle.props.guess)
        handle.props.onDone(section === list.section ? data.show : null)
        return
      }
      error = data.error ?? 'That didn’t work. Try again.'
    } catch {
      busy = null
      error = "Couldn't make the show. Is TMS running?"
    }
    handle.update()
  }

  void search()

  return () => (
    <dialog
      class="online-dialog"
      aria-label="New show"
      mix={[
        ref((node) => (node as HTMLDialogElement).showModal()),
        on('close', () => handle.props.onDone(null)),
        on('click', (event) => {
          if (event.target === event.currentTarget) handle.props.onDone(null)
        }),
      ]}
    >
      <div class="sheet online-sheet">
        <h2>New show</h2>
        <div class="new-show-name">
          <label class="field">
            Name
            <input
              value={name}
              mix={[
                on('input', (event) => {
                  name = event.currentTarget.value
                  nameTyped = true
                  handle.update()
                }),
                on('keydown', (event) => {
                  if (event.key === 'Enter') event.preventDefault()
                }),
              ]}
            />
          </label>
          <div class="segmented" role="group" aria-label="Listed under">
            {(['shows', 'anime'] as const).map((choice) => (
              <button
                type="button"
                aria-current={section === choice ? 'true' : undefined}
                mix={on('click', () => {
                  if (section === choice) return
                  section = choice
                  void search()
                })}
              >
                {choice === 'shows' ? 'Shows' : 'Anime'}
              </button>
            ))}
          </div>
        </div>

        <label class="new-show-choice">
          <input
            type="radio"
            name="new-show-online"
            checked={online}
            mix={on('change', () => {
              online = true
              handle.update()
            })}
          />
          <span>
            <strong>Find it on {source}</strong>
            <span class="muted">Description, year, cover and banner for the show.</span>
          </span>
        </label>
        {online && (
          <div class="new-show-search">
            <div class="online-search">
              <input
                aria-label={`Search ${source}`}
                value={query}
                mix={[
                  on('input', (event) => {
                    query = event.currentTarget.value
                    // Drawn with value={query}: without redrawing, Remix puts the old text back.
                    handle.update()
                  }),
                  on('keydown', (event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    void search()
                  }),
                ]}
              />
              <button type="button" mix={on('click', () => void search())}>
                Search
              </button>
            </div>
            {results && results.length === 0 && !busy && !error && <p class="muted">Nothing found. Try fewer words, or the original title.</p>}
            {results && results.length > 0 && (
              <ul class="online-results">
                {results.map((result) => (
                  <li class={picked === result.id ? 'picked' : undefined}>
                    <label class="new-show-result">
                      <input
                        type="radio"
                        name="new-show-match"
                        checked={picked === result.id}
                        mix={on('change', () => {
                          picked = result.id
                          if (!nameTyped) name = result.title
                          handle.update()
                        })}
                      />
                      {result.poster ? <img src={onlineImageUrl(result.poster, 'w92')} alt="" loading="lazy" /> : <span class="online-no-poster" />}
                      <span class="online-result-text">
                        <strong>{result.title}</strong>
                        <span class="muted">{[result.originalTitle, result.detail].filter(Boolean).join(' · ')}</span>
                        {result.overview && <span class="muted online-overview">{result.overview}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <label class="new-show-choice">
          <input
            type="radio"
            name="new-show-online"
            checked={!online}
            mix={on('change', () => {
              online = false
              handle.update()
            })}
          />
          <span>
            <strong>No online info</strong>
            <span class="muted">For fan edits like One Piece Kai. Its episodes keep the names you give them.</span>
          </span>
        </label>

        {error && <p class="error">{error}</p>}
        {busy && <p class="muted">{busy}</p>}
        <div class="sheet-buttons">
          <button type="button" class="quiet" mix={on('click', () => handle.props.onDone(null))}>
            Cancel
          </button>
          <button type="button" class="primary" mix={on('click', () => void create())}>
            Create show
          </button>
        </div>
      </div>
    </dialog>
  )
}
