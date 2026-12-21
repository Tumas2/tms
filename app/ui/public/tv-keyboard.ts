// The TV view's on-screen keyboard: for searching with a controller or a remote, which
// can't type. A on the search box opens it; the D-pad moves between the keys and A types. Search
// (or Start) searches, landing on the first result; B closes it without searching. L deletes, R
// adds a space. A guide under the keys shows these with the controller's own button names.
// QWERTY, English letters only; search ignores accents, so "a"
// finds "å". Searching only at the end: on the box each search reloads the page (no Navigation
// API in its browser), which flashed on every key.

import { navigate } from 'remix/component'

const ROWS = [[...'1234567890'], [...'qwertyuiop'], [...'asdfghjkl', "'"], [...'zxcvbnm', '-', '.', '&']]
// After a search, the first result gets the focus (also after a reload).
const FOCUS_RESULT = 'tms-tv-keyboard-searched'

let panel: HTMLElement | null = null
let shown: HTMLElement | null = null
let text = ''

export function keyboardOpen(): boolean {
  return panel !== null
}

// The keys, for moving between them.
export function keyboardKeys(): HTMLElement[] {
  return panel ? [...panel.querySelectorAll<HTMLElement>('button')] : []
}

function searchInput(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>('#topbar-q')
}

function key(label: string, action: () => void, wide?: number): HTMLButtonElement {
  let button = document.createElement('button')
  button.type = 'button'
  button.className = 'tv-key'
  button.textContent = label
  button.dataset.key = label
  if (wide) button.style.gridColumn = `span ${wide}`
  button.addEventListener('click', action)
  return button
}

// --- The button guide, named as the controller in use names them ---

type Pad = 'xbox' | 'ps' | 'switch' | 'n64'

function padStyle(): Pad {
  let pads = typeof navigator.getGamepads === 'function' ? [...navigator.getGamepads()].filter((pad): pad is Gamepad => pad !== null && pad.connected) : []
  pads.sort((a, b) => b.timestamp - a.timestamp)
  let name = (pads[0]?.id ?? '').toLowerCase()
  if (name.includes('n64')) return 'n64'
  if (/playstation|dualsense|dualshock|sony|054c/.test(name)) return 'ps'
  if (/switch|pro controller|joy-con|nintendo|057e/.test(name)) return 'switch'
  return 'xbox'
}

// The buttons by where they are: bottom (type), right (close), shoulders, start.
const NAMES: Record<Pad, { type: string; close: string; left: string; right: string; start: string }> = {
  xbox: { type: 'A', close: 'B', left: 'LB', right: 'RB', start: 'Menu' },
  ps: { type: '✕', close: '○', left: 'L1', right: 'R1', start: 'Options' },
  switch: { type: 'B', close: 'A', left: 'L', right: 'R', start: '+' },
  n64: { type: 'A', close: 'B', left: 'L', right: 'R', start: 'Start' },
}

function guide(): HTMLElement {
  let names = NAMES[padStyle()]
  let row = document.createElement('div')
  row.className = 'tv-keyboard-guide'
  for (let [button, what] of [
    [names.type, 'Type'],
    [names.left, 'Delete'],
    [names.right, 'Space'],
    [names.start, 'Search'],
    [names.close, 'Close'],
  ]) {
    let item = document.createElement('span')
    let chip = document.createElement('kbd')
    chip.textContent = button
    item.append(chip, what)
    row.append(item)
  }
  return row
}

function build(): HTMLElement {
  let root = document.createElement('div')
  root.className = 'tv-keyboard'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-label', 'Keyboard')
  shown = document.createElement('div')
  shown.className = 'tv-keyboard-text'
  root.append(shown)
  let grid = document.createElement('div')
  grid.className = 'tv-keyboard-keys'
  for (let row of ROWS) for (let letter of row) grid.append(key(letter, () => type(letter)))
  grid.append(key('Space', () => type(' '), 4), key('Delete', () => erase(), 2), key('Clear', () => setText(''), 2), key('Search', () => finish(), 2))
  root.append(grid)
  // Only with a controller: a keyboard or a remote has none of these buttons.
  if (typeof navigator.getGamepads === 'function' && [...navigator.getGamepads()].some((pad) => pad?.connected)) root.append(guide())
  return root
}

function draw() {
  if (!shown) return
  shown.textContent = text || 'Type to search'
  shown.classList.toggle('empty', text === '')
}

function setText(value: string) {
  text = value.slice(0, 80)
  draw()
}

function type(letter: string) {
  // No space at the start, or two in a row.
  if (letter === ' ' && (text === '' || text.endsWith(' '))) return
  setText(text + letter)
}

function erase() {
  setText(text.slice(0, -1))
}

export function openKeyboard() {
  if (panel) return
  text = searchInput()?.value ?? ''
  panel = build()
  document.body.append(panel)
  draw()
  panel.querySelector<HTMLElement>('[data-key=q]')?.focus({ preventScroll: true })
}

function remove() {
  panel?.remove()
  panel = null
  shown = null
}

// B: closed without searching, back on the search box.
export function closeKeyboard() {
  if (!panel) return
  remove()
  searchInput()?.focus({ preventScroll: true })
}

// Search (or Start): the search page for what was typed, then the first result.
function finish() {
  let query = text.trim()
  remove()
  if (!query) {
    searchInput()?.focus({ preventScroll: true })
    return
  }
  let input = searchInput()
  if (input) input.value = query
  let url = `/search?q=${encodeURIComponent(query)}`
  try {
    sessionStorage.setItem(FOCUS_RESULT, '1')
  } catch {}
  if (location.pathname + location.search === url) focusFirstResult()
  else void navigate(url, { history: location.pathname === '/search' ? 'replace' : 'push' }).catch(() => {})
}

// After a search: the first result gets the focus. True when it did (tv.tsx skips its own restore).
export function focusFirstResult(): boolean {
  let wanted = false
  try {
    wanted = sessionStorage.getItem(FOCUS_RESULT) === '1'
    sessionStorage.removeItem(FOCUS_RESULT)
  } catch {}
  if (!wanted || location.pathname !== '/search') return false
  let first = document.querySelector<HTMLElement>('main .row-main a, main a.card')
  if (!first) return false
  first.focus({ preventScroll: true })
  first.scrollIntoView({ block: 'center' })
  return true
}

// The controller's shortcuts while it's open: L deletes, R adds a space, Start searches.
export function keyboardShortcut(keyName: string): boolean {
  if (!panel) return false
  if (keyName === 'MediaTrackPrevious') erase()
  else if (keyName === 'MediaTrackNext') type(' ')
  else if (keyName === 'MediaPlayPause') finish()
  else return false
  return true
}
