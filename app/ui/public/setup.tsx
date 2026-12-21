import { clientEntry, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { fromGamepad, startGamepadKeys } from './gamepad-keys.ts'

// The setup pages' own behaviour (app/actions/setup/controller.tsx). Setup pages are bare (no
// menu, no TV view), so this does what the TV view would: the arrows move to the nearest choice on screen, Back
// (Escape, a controller's B) goes to the previous step, and OK on a text box opens an on-screen keyboard (as in
// the TV app's Wi-Fi step). It also asks TMS for the step every 2 seconds, so the TV follows a phone along.

const LAYOUTS: Record<string, string[]> = {
  lower: ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm-._'],
  upper: ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL"', 'ZXCVBNM,?!'],
  symbols: ['1234567890', '!@#$%^&*()', '+=<>[]{}/\\', '~`|:;?,€£_'],
}

function choices(): HTMLElement[] {
  let scope: ParentNode = document.querySelector('.setup-keyboard') ?? document
  return [...scope.querySelectorAll<HTMLElement>('button:not([disabled]), a.button, input:not([type=hidden])')].filter(
    (node) => node.offsetParent !== null && !node.closest('.setup-back'),
  )
}

// The nearest choice in a direction, by where things are on screen (lists, grids and the keyboard alike).
function move(direction: 'up' | 'down' | 'left' | 'right') {
  let all = choices()
  let from = document.activeElement as HTMLElement | null
  if (!from || !all.includes(from)) return all[0]?.focus()
  let a = from.getBoundingClientRect()
  let best: HTMLElement | null = null
  let bestScore = Infinity
  for (let node of all) {
    if (node === from) continue
    let b = node.getBoundingClientRect()
    let dx = b.left + b.width / 2 - (a.left + a.width / 2)
    let dy = b.top + b.height / 2 - (a.top + a.height / 2)
    let ahead = { up: -dy, down: dy, left: -dx, right: dx }[direction]
    if (ahead <= 1) continue
    let score = ahead + (direction === 'up' || direction === 'down' ? Math.abs(dx) : Math.abs(dy)) * 2
    if (score < bestScore) {
      bestScore = score
      best = node
    }
  }
  best?.focus()
  best?.scrollIntoView({ block: 'nearest' })
}

// --- The on-screen keyboard, for a text box ---

let keyboard: { root: HTMLElement; input: HTMLInputElement; type: (text: string) => void; erase: () => void } | null = null

function closeKeyboard() {
  if (!keyboard) return
  let { root, input } = keyboard
  root.remove()
  keyboard = null
  input.focus()
}

function openKeyboard(input: HTMLInputElement) {
  let layout = 'lower'
  let root = document.createElement('div')
  root.className = 'setup-keyboard'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-label', 'Keyboard')
  let shown = document.createElement('div')
  shown.className = 'setup-keyboard-text'
  let keys = document.createElement('div')
  keys.className = 'setup-keyboard-keys'
  root.append(shown, keys)

  let text = input.value
  let draw = () => {
    shown.textContent = text || ' '
  }
  let type = (more: string) => {
    text = (text + more).slice(0, 60)
    draw()
  }
  let erase = () => {
    text = text.slice(0, -1)
    draw()
  }
  let done = () => {
    input.value = text
    closeKeyboard()
    input.form?.requestSubmit()
  }
  let key = (label: string, action: () => void, span = 1, primary = false) => {
    let button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.style.gridColumn = `span ${span}`
    if (primary) button.className = 'primary'
    button.addEventListener('click', action)
    return button
  }
  let build = () => {
    let at = [...keys.children].indexOf(document.activeElement as Element)
    keys.replaceChildren(
      ...LAYOUTS[layout].flatMap((row) => [...row].map((ch) => key(ch, () => type(ch)))),
      key(layout === 'upper' ? 'abc' : 'ABC', () => {
        layout = layout === 'upper' ? 'lower' : 'upper'
        build()
      }, 2),
      key(layout === 'symbols' ? 'abc' : '#+=', () => {
        layout = layout === 'symbols' ? 'lower' : 'symbols'
        build()
      }, 2),
      key('Space', () => type(' '), 3),
      key('Delete', erase, 3),
      key('Clear', () => {
        text = ''
        draw()
      }, 4),
      key('Done', done, 6, true),
    )
    ;((keys.children[at] ?? keys.children[11]) as HTMLElement | undefined)?.focus()
  }
  document.body.append(root)
  keyboard = { root, input, type, erase }
  draw()
  build()
}

function onKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
  let target = document.activeElement
  let typing = target instanceof HTMLInputElement
  let arrows: Record<string, 'up' | 'down' | 'left' | 'right'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
  let handled = true
  if (arrows[event.key] && !(typing && (event.key === 'ArrowLeft' || event.key === 'ArrowRight'))) move(arrows[event.key])
  else if (['Escape', 'BrowserBack', 'GoBack'].includes(event.key)) {
    if (keyboard) closeKeyboard()
    else document.querySelector<HTMLButtonElement>('[data-back]')?.click()
  } else if (keyboard && event.key === 'MediaTrackPrevious') keyboard.erase()
  else if (keyboard && event.key === 'MediaTrackNext') keyboard.type(' ')
  // A keyboard plugged in types into the on-screen keyboard too.
  else if (keyboard && event.key.length === 1) keyboard.type(event.key)
  else if (keyboard && event.key === 'Backspace') keyboard.erase()
  // OK (or A) on a text box, before anything was typed into it with a real keyboard: the on-screen keyboard.
  else if (
    event.key === 'Enter' &&
    target instanceof HTMLInputElement &&
    document.documentElement.hasAttribute('data-tv') &&
    (fromGamepad(event) || target.value === target.defaultValue)
  )
    openKeyboard(target)
  else handled = false
  if (handled) {
    event.preventDefault()
    event.stopPropagation()
  }
}

export const SetupClient = clientEntry(import.meta.url, function SetupClient(handle: Handle<{ step: string }>) {
  function attach(_marker: HTMLElement, signal: AbortSignal) {
    document.addEventListener('keydown', onKey, { capture: true, signal })
    startGamepadKeys(signal)
    // On the TV the remote needs a starting point.
    if (document.documentElement.hasAttribute('data-tv') && !document.activeElement?.closest('.setup')) choices()[0]?.focus()
    let timer = setInterval(async () => {
      try {
        let state = (await (await fetch('/api/setup', { cache: 'no-store' })).json()) as { step: string }
        if (state.step === 'finished') location.replace('/')
        else if (state.step !== handle.props.step) location.replace('/setup')
      } catch {}
    }, 2000)
    signal.addEventListener('abort', () => clearInterval(timer))
  }
  return () => <span hidden mix={ref(attach)} />
})
