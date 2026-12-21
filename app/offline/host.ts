// What the app gives its offline pages, as `window.tmsApp.offline` (native/). The app keeps each
// downloaded item's pack (its rows from the server, see app/data/offline-pack.ts) and the progress
// saved while away; the offline pages build their database from these each time they start.

import type { OfflinePack, ProgressRow } from '../data/offline-pack.ts'

export interface OfflineHost {
  // The name of the server these downloads came from.
  serverName: string
  // Where "Try again" goes: the app's start page, which reconnects if the server answers.
  startPage: string
  packs(): Promise<OfflinePack[]>
  // Progress saved while away, not yet sent to the server.
  progress(): Promise<ProgressRow[]>
  saveProgress(row: ProgressRow): Promise<void>
}

declare global {
  interface Window {
    tmsApp?: { offline?: OfflineHost }
  }
}

// Outside the app (e.g. testing in a browser) there's nothing downloaded.
const empty: OfflineHost = {
  serverName: 'TMS',
  startPage: '/',
  packs: async () => [],
  progress: async () => [],
  saveProgress: async () => {},
}

export function getHost(): OfflineHost {
  return window.tmsApp?.offline ?? empty
}
