// The bridge level: one number for the contract between TMS and its apps (the
// phone app's window.tmsApp, the TV box's tmsApp.box, /api/server, /api/offline/*). It goes up only
// when a change would break an older app; small additions use feature checks instead. Plain code,
// shared by the server and the pages.

// What this server is built for, and the oldest app level it still works with.
export const BRIDGE_LEVEL = 1
export const BRIDGE_OLDEST = 1

export interface ServerBridge {
  level: number
  oldest: number
}

// What an app or box says it can talk.
export interface ClientBridge {
  oldest: number
  newest: number
}

// ok; missing: works, but the app lacks the newest things; update-client: the app is too old for
// this server; update-server: this server is too old for the app.
export type BridgeResult = 'ok' | 'missing' | 'update-client' | 'update-server'

function level(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : null
}

// An app's or box's bridge as it says it; anything missing or odd counts as level 1 (apps from
// before levels).
export function clientBridge(value: unknown): ClientBridge {
  let given = (value ?? {}) as { oldest?: unknown; newest?: unknown }
  let oldest = level(given.oldest) ?? 1
  let newest = level(given.newest) ?? 1
  return newest < oldest ? { oldest, newest: oldest } : { oldest, newest }
}

export function compareBridge(server: ServerBridge, client: ClientBridge): BridgeResult {
  if (client.newest < server.oldest) return 'update-client'
  if (client.oldest > server.level) return 'update-server'
  if (client.newest < server.level) return 'missing'
  return 'ok'
}
