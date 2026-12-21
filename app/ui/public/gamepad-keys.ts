// A controller works TMS like the remote: its presses become the keys the TV view and the
// video player already understand. D-pad or left stick = arrows (held: repeats), A = Enter, B = Back,
// Start = play/pause, LB/RB = 30 seconds back/forward. Not on the game page, which uses the controller
// itself. Buttons are numbered as in the browser's "standard" layout (an Xbox pad).

const REPEAT_AFTER = 400
const REPEAT_EVERY = 130

const BUTTON_KEYS: Record<number, string> = {
  0: 'Enter',
  1: 'Escape',
  4: 'MediaTrackPrevious',
  5: 'MediaTrackNext',
  9: 'MediaPlayPause',
}

// Events made here, so a listener can tell a controller from a keyboard.
const made = new WeakSet<Event>()

export function fromGamepad(event: Event): boolean {
  return made.has(event)
}

function press(key: string) {
  let target = (document.activeElement as HTMLElement | null) ?? document.body
  let event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  made.add(event)
  target.dispatchEvent(event)
  // A made-up Enter doesn't open links or press buttons by itself.
  if (key === 'Enter' && !event.defaultPrevented && target !== document.body) target.click()
}

function directionOf(pad: Gamepad): string | null {
  let b = (i: number) => Boolean(pad.buttons[i]?.pressed)
  if (b(12)) return 'ArrowUp'
  if (b(13)) return 'ArrowDown'
  if (b(14)) return 'ArrowLeft'
  if (b(15)) return 'ArrowRight'
  let [x = 0, y = 0] = pad.axes
  if (Math.max(Math.abs(x), Math.abs(y)) < 0.5) return null
  return Math.abs(x) > Math.abs(y) ? (x < 0 ? 'ArrowLeft' : 'ArrowRight') : y < 0 ? 'ArrowUp' : 'ArrowDown'
}

let started = false

export function startGamepadKeys(signal: AbortSignal) {
  if (started || typeof navigator.getGamepads !== 'function') return
  started = true
  // What each pad held last time. A pad seen for the first time counts as holding what it holds, so
  // the press that opened this page doesn't press again here.
  let held = new Map<number, Set<string>>()
  let repeat = new Map<number, { key: string; next: number }>()
  let polling = false

  let poll = () => {
    if (signal.aborted) {
      started = false
      return
    }
    let pads = [...navigator.getGamepads()].filter((pad): pad is Gamepad => pad !== null && pad.connected)
    if (pads.length === 0) {
      polling = false
      return
    }
    let now = performance.now()
    // Not while the box's native video player is on top: it reads the controller itself.
    let visible = document.visibilityState === 'visible' && !document.documentElement.hasAttribute('data-native-video')
    for (let pad of pads) {
      let down = new Set<string>()
      for (let [i, key] of Object.entries(BUTTON_KEYS)) if (pad.buttons[Number(i)]?.pressed) down.add(key)
      let direction = directionOf(pad)
      if (direction) down.add(direction)
      let before = held.get(pad.index)
      held.set(pad.index, down)
      if (!before || !visible) continue
      for (let key of down) if (!before.has(key)) press(key)
      // Holding a direction moves on, like a held arrow key.
      let r = repeat.get(pad.index)
      if (!direction) repeat.delete(pad.index)
      else if (!r || r.key !== direction) repeat.set(pad.index, { key: direction, next: now + REPEAT_AFTER })
      else if (now >= r.next) {
        r.next = now + REPEAT_EVERY
        press(direction)
      }
    }
    requestAnimationFrame(poll)
  }
  let begin = () => {
    if (polling) return
    polling = true
    requestAnimationFrame(poll)
  }
  window.addEventListener('gamepadconnected', begin, { signal })
  signal.addEventListener('abort', () => {
    started = false
  })
  begin()
}
