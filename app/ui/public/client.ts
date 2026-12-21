// What kind of client a page runs in, in one place: the TMS app tells the pages
// through window.tmsApp (the TV box: tmsApp.box; the phone, tablet and desktop apps: tmsApp.device
// and deviceKind); without it, a browser. Pages use this instead of checking tmsApp themselves.

export type ClientKind = 'box' | 'phone' | 'tablet' | 'computer' | 'browser'

// The parts of window.tmsApp that say what the client is (features are checked where they're used).
interface AppInfo {
  box?: unknown
  device?: { id?: string }
  deviceKind?: string
  games?: unknown
}

export function tmsApp<T = AppInfo>(): T | null {
  if (typeof window === 'undefined') return null
  return ((window as { tmsApp?: T }).tmsApp ?? null) as T | null
}

export function clientKind(): ClientKind {
  let app = tmsApp()
  if (!app) return 'browser'
  if (app.box) return 'box'
  if (app.deviceKind === 'computer' || app.deviceKind === 'tablet') return app.deviceKind
  return app.device || app.games ? 'phone' : 'browser'
}

// The TV view is on (the box, or a TV's browser): pages built for a remote or a controller.
export function tvView(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute('data-tv')
}

// The word for this device in texts: "On this phone", "Remove from this box". A browser counts as a
// phone (only the apps keep downloads).
export function deviceWord(): 'phone' | 'tablet' | 'computer' | 'box' {
  let kind = clientKind()
  return kind === 'browser' ? 'phone' : kind
}


// What went wrong, from a failed call: the TMS apps reject with a plain string (Tauri's invoke), the
// page's own code with an Error.
export function errorText(error: unknown, fallback = 'That didn’t work.'): string {
  if (typeof error === 'string') return error || fallback
  return (error as Error | null)?.message || fallback
}
