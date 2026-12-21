// Remote buttons on the TV box: what a button can do, its name on screen, and
// keeping the box's copy of the settings up to date (app/data/remote-keys.ts keeps them in TMS).

export const REMOTE_ACTIONS = [
  { value: 'back', label: 'Back' },
  { value: 'home', label: 'Home' },
  { value: 'ok', label: 'OK' },
  { value: 'up', label: 'Up' },
  { value: 'down', label: 'Down' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'play-pause', label: 'Play/pause' },
  { value: 'tv-power', label: 'Turn the TV on/off' },
  { value: 'volume-up', label: 'Volume up' },
  { value: 'volume-down', label: 'Volume down' },
  { value: 'box-off', label: 'Turn this box off' },
  { value: 'nothing', label: 'Nothing' },
] as const

export type RemoteAction = (typeof REMOTE_ACTIONS)[number]['value']

export interface RemoteKeys {
  name: string
  // Button → action; a button not listed does what it does by itself.
  buttons: Record<string, RemoteAction>
}

export interface BoxKeysState {
  // The service (box/tms-keys.py) runs.
  running: boolean
  learning: boolean
  devices: { kind: string; name: string }[]
  last: { kind: string; name: string; button: string; at: number } | null
  mappings: Record<string, Record<string, RemoteAction>>
}

export interface BoxKeys {
  state(): Promise<BoxKeysState>
  learn(on: boolean): Promise<void>
  save(mappings: Record<string, Record<string, RemoteAction>>): Promise<void>
}

export function boxKeys(): BoxKeys | null {
  if (typeof window === 'undefined') return null
  let keys = (window as { tmsApp?: { box?: { keys?: BoxKeys } } }).tmsApp?.box?.keys
  return typeof keys?.state === 'function' ? keys : null
}

export function actionLabel(action: string): string {
  return REMOTE_ACTIONS.find((a) => a.value === action)?.label ?? action
}

const BUTTON_NAMES: Record<string, string> = {
  KEY_POWER: 'Power',
  KEY_ENTER: 'OK / Enter',
  KEY_ESC: 'Esc',
  KEY_BACKSPACE: 'Backspace',
  KEY_COMPOSE: 'Menu',
  KEY_PLAYPAUSE: 'Play/pause',
  KEY_HOMEPAGE: 'Home',
  BTN_LEFT: 'Left click',
  BTN_RIGHT: 'Right click',
  BTN_MIDDLE: 'Middle click',
}

// "KEY_VOLUMEUP" → "Volumeup", with friendlier names for the usual ones.
export function buttonLabel(button: string): string {
  if (BUTTON_NAMES[button]) return BUTTON_NAMES[button]
  let rest = button.replace(/^(KEY|BTN)_/, '').replace(/_/g, ' ').toLowerCase()
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

export function forBox(all: Record<string, RemoteKeys>): Record<string, Record<string, RemoteAction>> {
  return Object.fromEntries(Object.entries(all).map(([kind, remote]) => [kind, remote.buttons]))
}

// The box's copy from TMS: when the TV view starts and when the page changes them.
export async function syncRemoteKeys(given?: Record<string, RemoteKeys>): Promise<Record<string, RemoteKeys> | null> {
  let keys = boxKeys()
  if (!keys) return null
  let all =
    given ??
    ((await fetch('/api/remote-keys', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)) as Record<string, RemoteKeys> | null)
  if (all) await keys.save(forBox(all)).catch(() => {})
  return all
}
