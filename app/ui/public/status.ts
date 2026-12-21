import type { LiveStatus } from '../../data/status.ts'

// One shared poll of /status for every live component on the page: every 2 seconds while the tab
// is visible, not at all while it's hidden.
type Listener = (status: LiveStatus) => void

const listeners = new Set<Listener>()
let timer: ReturnType<typeof setTimeout> | null = null

async function poll() {
  timer = null
  if (listeners.size === 0 || document.visibilityState !== 'visible') return
  try {
    let response = await fetch('/status', { cache: 'no-store' })
    if (response.ok) {
      let status = (await response.json()) as LiveStatus
      for (let listener of listeners) listener(status)
    }
  } catch {
    // The server may be restarting; try again next time.
  }
  schedule()
}

function schedule() {
  if (timer === null && listeners.size > 0) timer = setTimeout(poll, 2000)
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && timer === null) void poll()
  })
}

// Calls the listener with each new status until the signal aborts (the component is removed).
// Components also run on the server while the page is rendered; there's nothing to poll there.
export function subscribe(signal: AbortSignal, listener: Listener) {
  if (typeof document === 'undefined') return
  listeners.add(listener)
  signal.addEventListener('abort', () => listeners.delete(listener))
  if (timer === null) void poll()
}
