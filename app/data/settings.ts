import type { Database } from 'remix/data-table'

import { settings } from './tables.ts'

// App-wide settings chosen in Manage. A setting that was never changed has its default.

// Video above 1080p (such as 4K) is scaled down to 1080p when preparing. Off: kept as it is.
const SCALE = 'scale_above_1080p'

export async function scaleAbove1080p(db: Database): Promise<boolean> {
  return (await db.find(settings, SCALE))?.value === 'yes'
}

export async function setScaleAbove1080p(db: Database, on: boolean) {
  await db.query(settings).upsert({ key: SCALE, value: on ? 'yes' : 'no' })
}

// The format videos are prepared in (app/media/process.ts): 'h264' (the default: plays everywhere) or 'hevc'.
const FORMAT = 'video_format'

export async function videoFormat(db: Database): Promise<'h264' | 'hevc'> {
  return (await db.find(settings, FORMAT))?.value === 'hevc' ? 'hevc' : 'h264'
}

export async function setVideoFormat(db: Database, format: 'h264' | 'hevc') {
  await db.query(settings).upsert({ key: FORMAT, value: format })
}

// The time zone nightly work runs in (backups, updates): an IANA name like Europe/Stockholm, chosen in setup.
// Never chosen: the server's own (TZ in compose.yaml or dev.sh). Node follows a change of
// process.env.TZ at once, so it's applied at start and whenever it's changed.
const TIME_ZONE = 'time_zone'
// The server's own, read when asked: this file is also in the app's offline pages, where there's no process (a
// module-level process.env stopped the whole offline page, a black screen away from home).
let serverTimeZone: string | null = null
function serverZone(): string {
  serverTimeZone ??= globalThis.process?.env?.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone
  return serverTimeZone
}

export function validTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return name.includes('/') || name === 'UTC'
  } catch {
    return false
  }
}

export async function timeZone(db: Database): Promise<string> {
  let chosen = (await db.find(settings, TIME_ZONE))?.value
  return chosen && validTimeZone(chosen) ? chosen : serverZone()
}

export async function setTimeZone(db: Database, name: string) {
  await db.query(settings).upsert({ key: TIME_ZONE, value: name })
  process.env.TZ = name
}

export async function applyTimeZone(db: Database) {
  process.env.TZ = await timeZone(db)
}

// How far the first-run setup has got: a step's name, or 'finished'. Never started: null.
const SETUP = 'setup_step' // also in setup-state.ts

export async function setupStep(db: Database): Promise<string | null> {
  return (await db.find(settings, SETUP))?.value ?? null
}

export async function setSetupStep(db: Database, step: string) {
  await db.query(settings).upsert({ key: SETUP, value: step })
}
