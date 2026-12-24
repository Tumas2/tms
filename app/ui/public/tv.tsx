import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { fromGamepad, startGamepadKeys } from './gamepad-keys.ts'
import { TV_KEY, TV_WIDTH } from './tv-boot.ts'
import { Icon } from './icons.tsx'
import { boxKeys, syncRemoteKeys } from './remote-keys.ts'
import { closeKeyboard, focusFirstResult, keyboardKeys, keyboardOpen, keyboardShortcut, openKeyboard } from './tv-keyboard.ts'

// The TV view: the same pages, drawn bigger, used with a remote. The arrow keys move
// between buttons and covers by where they are on the screen, Enter opens, Back goes back. On a
// video, Left/Right jump 10 seconds and Enter plays or pauses. A controller works the same
// (gamepad-keys.ts). Turned on by the switch in the sidebar (remembered on this device), by /tv, or
// by itself on a TV (see tv-boot.ts).

const OFFER_KEY = 'tms-tv-offer'
// The box's remote buttons were fetched from TMS since the TV app started.
const KEYS_SYNCED = 'tms-remote-keys-synced'
const FOCUS_KEY = 'tms-tv-focus:'

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function tvOn(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute('data-tv')
}

function setZoom() {
  document.documentElement.style.setProperty('--tv-zoom', String(Math.min(2, Math.max(1, window.innerWidth / TV_WIDTH))))
  fixContainerUnits()
}

// WebKit (the box's browser) works out container units (cqw) from the zoomed size and then zooms the
// result again, so text sized by its tile came out 1.5 to 2 times too big, more on bigger screens.
// Measured here: --cq-fix is how much too big, and styles.ts divides by it.
function fixContainerUnits() {
  let probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;container-type:inline-size;width:100px'
  let inner = document.createElement('span')
  inner.style.fontSize = '10cqw'
  probe.append(inner)
  document.body.append(probe)
  let fix = parseFloat(getComputedStyle(inner).fontSize) / 10
  probe.remove()
  document.documentElement.style.setProperty('--cq-fix', String(Number.isFinite(fix) && fix > 0 ? fix : 1))
}

export function setTv(on: boolean) {
  storage()?.setItem(TV_KEY, on ? 'on' : 'off')
  let html = document.documentElement
  if (on) {
    html.setAttribute('data-tv', '')
    setZoom()
  } else {
    html.removeAttribute('data-tv')
    html.style.removeProperty('--tv-zoom')
    html.style.removeProperty('--cq-fix')
  }
  window.dispatchEvent(new Event('tms-tv'))
}

// --- Moving around with the arrow keys ---

type Direction = 'up' | 'down' | 'left' | 'right'

const DIRECTIONS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, video, [tabindex]:not([tabindex="-1"])'

// Fixed along the screen's edge (the player bar): only reached when nothing else is that way, so
// Down from the last row on screen scrolls to the next row instead of jumping into the bar.
const FIXED = '.player, .tabbar'

function visible(el: HTMLElement): boolean {
  if (el.closest('[hidden], [inert]') || el.getClientRects().length === 0) return false
  // Inside a closed <details> (a menu, the bell's panel), only its summary shows. Browsers still
  // report sizes for what's inside, so this is checked by hand.
  let closed = el.closest('details:not([open])')
  while (closed) {
    if (el.tagName !== 'SUMMARY' || el.parentElement !== closed) return false
    closed = closed.parentElement?.closest('details:not([open])') ?? null
  }
  return getComputedStyle(el).visibility !== 'hidden'
}

// The sidebar, the player bar, or the page itself. Up and Down stay in the same area; Left and
// Right cross between them.
function area(el: Element): string {
  return el.closest('.sidebar') ? 'sidebar' : el.closest(FIXED) ? 'bar' : 'page'
}

// What can be reached: everything on the page, or only the open sheet (a dialog over the page).
function candidates(): HTMLElement[] {
  // The on-screen keyboard keeps the focus while it's open.
  if (keyboardOpen()) return keyboardKeys()
  let sheet = document.querySelector<HTMLElement>('.sheet-backdrop .sheet')
  let scope: ParentNode = sheet ?? document
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible)
}

// How far `to` is from `from` going that way (Infinity when it isn't that way at all). Things in
// line come first (a row going sideways, a column going up or down), then the nearest.
function distance(from: DOMRect, to: DOMRect, direction: Direction): number {
  let slack = 4
  let primary: number
  let overlap: number
  let offset: number
  if (direction === 'right' || direction === 'left') {
    primary = direction === 'right' ? to.left - from.right : from.left - to.right
    if (primary < -slack) return Infinity
    overlap = Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top)
    offset = Math.abs(to.top + to.height / 2 - (from.top + from.height / 2))
  } else {
    primary = direction === 'down' ? to.top - from.bottom : from.top - to.bottom
    if (primary < -slack) return Infinity
    overlap = Math.min(from.right, to.right) - Math.max(from.left, to.left)
    offset = Math.abs(to.left + to.width / 2 - (from.left + from.width / 2))
  }
  let gap = overlap > 0 ? 0 : -overlap
  return Math.max(0, primary) + gap * 3 + offset * 0.05
}

function focus(el: HTMLElement) {
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: el.closest(FIXED) ? 'nearest' : 'center', inline: 'nearest', behavior: 'smooth' })
}

// Where to start on a page: a video, the main button, the first cover or row, or the first thing in the content.
function start(list: HTMLElement[]): HTMLElement | undefined {
  let main = document.querySelector('main') ?? document.body
  let inContent = list.filter((el) => main.contains(el) && !el.closest('.topbar, .crumbs, ' + FIXED))
  return (
    inContent.find((el) => el.tagName === 'VIDEO') ??
    inContent.find((el) => el.matches('.hero .button.primary, .hero button.primary')) ??
    inContent.find((el) => el.matches('.card')) ??
    // A list of results or episodes: its first one.
    inContent.find((el) => el.matches('.row-main a, .row .play-button')) ??
    inContent[0] ??
    // Nothing on the page itself: the section you're in, in the sidebar.
    list.find((el) => el.matches('.sidebar [aria-current="page"]')) ??
    list[0]
  )
}

function move(direction: Direction): boolean {
  let list = candidates()
  let current = document.activeElement as HTMLElement | null
  if (!current || current === document.body || !list.includes(current)) {
    let first = start(list)
    if (first) focus(first)
    return Boolean(first)
  }
  let from = current.getBoundingClientRect()
  let pick = (pool: HTMLElement[]) => {
    let best: HTMLElement | null = null
    let bestScore = Infinity
    for (let el of pool) {
      if (el === current || el.contains(current) || current!.contains(el)) continue
      let score = distance(from, el.getBoundingClientRect(), direction)
      if (score < bestScore) {
        best = el
        bestScore = score
      }
    }
    return best
  }
  let here = area(current)
  let sideways = direction === 'left' || direction === 'right'
  // Up and Down stay in this area; from the page, the player bar is reached last.
  let pool = sideways ? list : list.filter((el) => area(el) === here || (here === 'page' && area(el) === 'bar'))
  let best = here === 'bar' ? pick(pool) : (pick(pool.filter((el) => area(el) !== 'bar')) ?? pick(pool))
  // Into the sidebar: land on the section you're in.
  if (best && direction === 'left' && here !== 'sidebar' && area(best) === 'sidebar') {
    best = document.querySelector<HTMLElement>('.sidebar [aria-current="page"]') ?? best
  }
  if (best) focus(best)
  return Boolean(best)
}

// --- Remembering where you were, so Back lands on the same cover ---

function keyOf(el: HTMLElement): string {
  if (el instanceof HTMLAnchorElement) return `a ${el.getAttribute('href')}`
  if (el.id) return `#${el.id}`
  return `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 60) ?? ''}`
}

function pageKey(): string {
  return FOCUS_KEY + location.pathname + location.search
}

function remember(el: HTMLElement) {
  try {
    sessionStorage.setItem(pageKey(), keyOf(el))
  } catch {}
}

function restore() {
  if (!tvOn() || keyboardOpen()) return
  if (focusFirstResult()) return
  let list = candidates()
  let saved: string | null = null
  try {
    saved = sessionStorage.getItem(pageKey())
  } catch {}
  // Coming up from a page below (Back): the link to that page.
  let from = saved?.startsWith('up ') ? saved.slice(3).split(' ') : null
  let linkTo = (candidate: HTMLElement) => candidate instanceof HTMLAnchorElement && from!.includes((candidate.getAttribute('href') ?? '').split('#')[0])
  let el = (saved && list.find((candidate) => (from ? linkTo(candidate) : keyOf(candidate) === saved))) || start(list)
  if (el) {
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
}

// --- Back ---

// Closes what's open over the page: the on-screen keyboard, a sheet, a menu, full screen.
function closeOpen(): boolean {
  if (keyboardOpen()) {
    closeKeyboard()
    return true
  }
  // The player's queue panel closes itself on Escape.
  if (document.querySelector('.queue-panel')) return false
  // An open sheet closes with its Cancel or Close button.
  let sheet = document.querySelector<HTMLElement>('.sheet-backdrop .sheet')
  if (sheet) {
    let buttons = [...sheet.querySelectorAll<HTMLButtonElement>('button')]
    let close = buttons.find((button) => /^(cancel|close)$/i.test(button.textContent?.trim() ?? '')) ?? buttons.find((b) => b.classList.contains('quiet'))
    close?.click()
    return true
  }
  // An open menu ("…") closes.
  let menu = document.querySelector<HTMLDetailsElement>('details[open]')
  if (menu) {
    menu.open = false
    menu.querySelector('summary')?.focus()
    return true
  }
  if (document.fullscreenElement) {
    void document.exitFullscreen()
    return true
  }
  return false
}

// B or Escape in the TV view: close what's open, else one level up.
function goBack(): boolean {
  return closeOpen() || goUp()
}

// One level up (Shell's `up`): an episode to its show, the show to Shows, Shows to Home, whatever
// came before. The link to the page you leave gets the focus there.
function goUp(): boolean {
  let up = document.querySelector<HTMLElement>('main [data-up]')?.dataset.up
  if (!up) return false
  let target = new URL(up, location.href)
  try {
    sessionStorage.setItem(FOCUS_KEY + target.pathname + target.search, `up ${location.pathname + location.search} ${location.pathname}`)
  } catch {}
  // Came from there: going back keeps its scroll.
  let navigation = (window as { navigation?: { currentEntry?: { index: number }; entries(): { url: string | null }[] } }).navigation
  let index = navigation?.currentEntry?.index ?? -1
  let previous = index > 0 ? navigation!.entries()[index - 1]?.url : null
  if (previous) {
    let url = new URL(previous)
    if (url.pathname === target.pathname && url.search === target.search) {
      history.back()
      return true
    }
  }
  location.assign(target.href)
  return true
}

function atEdge(input: HTMLInputElement | HTMLTextAreaElement, direction: 'left' | 'right'): boolean {
  try {
    let { selectionStart, selectionEnd, value } = input
    if (selectionStart === null || selectionEnd === null) return true
    return direction === 'right' ? selectionEnd === value.length : selectionStart === 0
  } catch {
    return true
  }
}

function typing(el: Element | null): boolean {
  return Boolean(el?.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable]'))
}

// --- Video ---

function videoKeys(event: KeyboardEvent, video: HTMLVideoElement): boolean {
  let skip = (seconds: number) => {
    video.currentTime = Math.max(0, Math.min(video.duration || Infinity, video.currentTime + seconds))
  }
  switch (event.key) {
    case 'ArrowLeft':
      skip(-10)
      return true
    case 'ArrowRight':
      skip(10)
      return true
    case 'Enter':
    case ' ':
    case 'MediaPlayPause':
      if (video.paused) void video.play().catch(() => {})
      else video.pause()
      return true
    case 'MediaPlay':
      void video.play().catch(() => {})
      return true
    case 'MediaPause':
    case 'MediaStop':
      video.pause()
      return true
    case 'MediaFastForward':
    case 'MediaTrackNext':
      skip(30)
      return true
    case 'MediaRewind':
    case 'MediaTrackPrevious':
      skip(-30)
      return true
  }
  return false
}

// Outside the TV view: the arrow keys and a controller move around every page
// too, with a clear outline while doing so (data-keynav, until the mouse or a finger is used). B or
// Escape only close what's open; a controller's B then goes back a page. On a phone, Android hands
// a controller's D-pad to the page as arrow keys, so those count as well.
function onKeyNormal(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
  let target = document.activeElement
  if (['Escape', 'BrowserBack', 'GoBack'].includes(event.key)) {
    // The player's queue panel closes itself.
    if (document.querySelector('.queue-panel')) return
    if (closeOpen() || (fromGamepad(event) && history.length > 1 && (history.back(), true))) {
      event.preventDefault()
      event.stopPropagation()
    }
    return
  }
  let direction = DIRECTIONS[event.key]
  if (!direction || target?.closest('video, select, input[type="range"], .player')) return
  if (typing(target) && (direction === 'left' || direction === 'right' || !fromGamepad(event))) return
  if (move(direction)) {
    document.documentElement.setAttribute('data-keynav', '')
    event.preventDefault()
    event.stopPropagation()
  }
}

function onKey(event: KeyboardEvent) {
  if (!tvOn()) return onKeyNormal(event)
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
  let target = document.activeElement
  if (keyboardShortcut(event.key)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  // A or Enter on the search box: the on-screen keyboard (a keyboard's own Enter, after typing, searches).
  if (event.key === 'Enter' && target instanceof HTMLInputElement && target.type === 'search' && (fromGamepad(event) || target.value === target.defaultValue)) {
    event.preventDefault()
    event.stopPropagation()
    openKeyboard()
    return
  }
  let video = target instanceof HTMLVideoElement ? target : null
  // Media keys work on the page's video wherever the focus is.
  if (!video && event.key.startsWith('Media')) video = document.querySelector('video')
  if (video && videoKeys(event, video)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  // A remote's Home (Remote buttons on the box, box/tms-keys.py): Home.
  if (event.key === 'BrowserHome') {
    event.preventDefault()
    event.stopPropagation()
    if (location.pathname !== '/') location.assign('/')
    return
  }
  if (['Escape', 'BrowserBack', 'GoBack'].includes(event.key) || (event.key === 'Backspace' && !typing(target))) {
    if (goBack()) {
      event.preventDefault()
      event.stopPropagation()
    }
    return
  }
  // A select opens its list with Enter; the arrows move on.
  if (event.key === 'Enter' && target instanceof HTMLSelectElement) {
    event.preventDefault()
    try {
      target.showPicker()
    } catch {}
    return
  }
  let direction = DIRECTIONS[event.key]
  if (!direction) return
  // While typing, Left and Right move the cursor in the text; at its end (or start) they move on.
  if (typing(target) && (direction === 'left' || direction === 'right') && !atEdge(target as HTMLInputElement, direction)) return
  if (move(direction)) {
    event.preventDefault()
    event.stopPropagation()
  }
}

// --- The component: keys, remembering, the offer on big screens ---

export const TvView = clientEntry(import.meta.url, function TvView(handle: Handle) {
  let offering = false
  let offered = false

  function attach(_marker: HTMLElement, signal: AbortSignal) {
    document.addEventListener('keydown', onKey, { capture: true, signal })
    startGamepadKeys(signal)
    // On the box: its copy of the remote buttons from TMS, once each time the TV app starts.
    if (boxKeys()) {
      let synced = false
      try {
        synced = sessionStorage.getItem(KEYS_SYNCED) === '1'
        sessionStorage.setItem(KEYS_SYNCED, '1')
      } catch {}
      if (!synced) void syncRemoteKeys()
    }
    // Using the arrow keys on a big screen: offer the TV view once, unless it was declined before.
    document.addEventListener(
      'keydown',
      (event) => {
        if (tvOn() || offered || !DIRECTIONS[event.key] || event.ctrlKey || event.metaKey || event.altKey) return
        // Only on a big screen (a computer, a TV, a phone on a big screen): not on a phone's own.
        if (window.innerWidth < 1000 || window.innerHeight < 560) return
        if ((document.activeElement as Element | null)?.closest('input, select, textarea, video, [contenteditable]')) return
        if (storage()?.getItem(OFFER_KEY) === 'no') return
        offered = true
        offering = true
        handle.update()
        // From a controller: on the switch, so A turns the TV view on.
        if (fromGamepad(event)) setTimeout(() => document.querySelector<HTMLElement>('.tv-offer .primary')?.focus(), 0)
      },
      // Capture, next to onKey: it stops the arrow keys it uses from going further.
      { capture: true, signal },
    )
    document.addEventListener('focusin', (event) => tvOn() && event.target instanceof HTMLElement && remember(event.target), { signal })
    // The outline from moving with keys goes when the mouse or a finger is used.
    document.addEventListener('pointerdown', () => document.documentElement.removeAttribute('data-keynav'), { capture: true, signal })
    // In the TV view the mouse pointer shows only while it moves (styles.ts). The browser also sends moves of its own when
    // the page under a still pointer changes: those are at the same place.
    let still: ReturnType<typeof setTimeout> | null = null
    let at = ''
    window.addEventListener(
      'mousemove',
      (event) => {
        let place = `${event.screenX},${event.screenY}`
        let moved = at !== '' && at !== place
        at = place
        if (!moved) return
        document.documentElement.setAttribute('data-pointer', '')
        if (still) clearTimeout(still)
        still = setTimeout(() => document.documentElement.removeAttribute('data-pointer'), 3000)
      },
      { capture: true, passive: true, signal },
    )
    window.addEventListener('resize', () => tvOn() && setZoom(), { signal })
    fixContainerUnits()
    // After moving to another page without reloading (Back included), pick up where you were.
    let navigation = (window as { navigation?: EventTarget }).navigation
    navigation?.addEventListener('navigatesuccess', () => setTimeout(restore, 60), { signal })
    setTimeout(restore, 60)
  }

  return () => (
    <>
      <span hidden mix={ref(attach)} />
      {offering && (
        <div class="tv-offer" role="dialog" aria-label="TV view">
          <span>
            <strong>Using the arrow keys?</strong> The TV view lets you move around with them, and draws everything bigger.
          </span>
          <span class="tv-offer-buttons">
            <button
              type="button"
              class="primary"
              mix={on('click', () => {
                offering = false
                setTv(true)
                handle.update()
                setTimeout(restore, 60)
              })}
            >
              Switch to TV view
            </button>
            <button
              type="button"
              class="quiet"
              mix={on('click', () => {
                offering = false
                storage()?.setItem(OFFER_KEY, 'no')
                handle.update()
              })}
            >
              No thanks
            </button>
          </span>
        </div>
      )}
    </>
  )
})

// The switch in the sidebar: "TV view", or "Leave TV view" while it's on.
export const TvSwitch = clientEntry(import.meta.url, function TvSwitch(handle: Handle) {
  let on_ = false
  let shown = false
  if (typeof window !== 'undefined') {
    window.addEventListener('tms-tv', () => {
      on_ = tvOn()
      handle.update()
    }, { signal: handle.signal })
    setTimeout(() => {
      on_ = tvOn()
      shown = true
      handle.update()
    }, 0)
  }
  return () => (
    <button type="button" class="side-link side-button" aria-pressed={shown ? (on_ ? 'true' : 'false') : undefined} mix={on('click', () => setTv(!tvOn()))}>
      <Icon name="tv" />
      {shown && on_ ? 'Leave TV view' : 'TV view'}
    </button>
  )
})
