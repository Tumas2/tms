import type { Database } from 'remix/data-table'

import { lastPlaybackAt } from '../data/activity.ts'
import { settings } from '../data/tables.ts'

// Nightly updates, for installs from the setup file (compose.yaml): an updater running next to TMS
// asks POST /api/update every minute (GET only looks, so checking on it never uses up an update). TMS says "due" once a night, at or after the chosen time
// (each install picks it, so nobody gets updated mid-show), when nothing has
// been played for 10 minutes; or right away after "Update now". The updater then pulls the newest
// image and restarts TMS with it; when there's no newer image, nothing happens.

// The build (commit) this is; null for the development version, which changes with the code.
export const version = process.env.TMS_VERSION && process.env.TMS_VERSION !== 'dev' ? process.env.TMS_VERSION : null

export const DEFAULT_UPDATE_TIME = '04:00'
// How long after the update time it may still happen (waiting for playback to stop).
const WINDOW = 3 * 3600_000
// Nothing played for this long counts as nobody watching.
const QUIET = 10 * 60_000

const TIME_KEY = 'update_time'
const CHECKED_KEY = 'update_checked_at'
const REQUESTED_KEY = 'update_requested'

// When the updater last asked, since TMS started (in memory).
let updaterSeenAt: number | null = null

async function get(db: Database, key: string): Promise<string | null> {
  return (await db.find(settings, key))?.value ?? null
}

async function put(db: Database, key: string, value: string | null) {
  if (value === null) await db.delete(settings, key)
  else await db.query(settings).upsert({ key, value })
}

export async function updateTime(db: Database): Promise<string> {
  return (await get(db, TIME_KEY)) ?? DEFAULT_UPDATE_TIME
}

// "HH:MM"; returns what's wrong, if anything.
export async function setUpdateTime(db: Database, time: string): Promise<string | null> {
  let match = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return 'Pick a time, like 04:00.'
  await put(db, TIME_KEY, `${match[1].padStart(2, '0')}:${match[2]}`)
  return null
}

export async function requestUpdate(db: Database) {
  await put(db, REQUESTED_KEY, String(Date.now()))
}

export interface UpdateStatus {
  version: string | null
  time: string
  checkedAt: number | null
  requested: boolean
  updaterSeenAt: number | null
}

export async function updateStatus(db: Database): Promise<UpdateStatus> {
  let checked = await get(db, CHECKED_KEY)
  return {
    version,
    time: await updateTime(db),
    checkedAt: checked ? Number(checked) : null,
    requested: (await get(db, REQUESTED_KEY)) !== null,
    updaterSeenAt,
  }
}

// The latest moment it was the update time, at or before now (today's or yesterday's).
export function lastUpdateTime(time: string, now: Date): number {
  let [hours, minutes] = time.split(':').map(Number)
  let at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes)
  if (at.getTime() > now.getTime()) at.setDate(at.getDate() - 1)
  return at.getTime()
}

// Whether to update now, and why (or why not).
export function decideUpdate(input: { now: Date; time: string; checkedAt: number | null; requested: boolean; lastPlayback: number }): {
  due: boolean
  reason: string
} {
  let { now, time, checkedAt, requested, lastPlayback } = input
  if (requested) return { due: true, reason: 'Update now was pressed' }
  let start = lastUpdateTime(time, now)
  if (now.getTime() - start > WINDOW) return { due: false, reason: 'not the update time' }
  if (checkedAt !== null && checkedAt >= start) return { due: false, reason: 'already updated tonight' }
  if (now.getTime() - lastPlayback < QUIET) return { due: false, reason: 'something is playing' }
  return { due: true, reason: 'update time' }
}

// What the updater would be told now, without taking the update (GET /api/update).
export async function previewUpdate(db: Database, now = new Date()): Promise<{ due: boolean; reason: string; version: string | null }> {
  let status = await updateStatus(db)
  return { ...decideUpdate({ now, time: status.time, checkedAt: status.checkedAt, requested: status.requested, lastPlayback: lastPlaybackAt() }), version }
}

// For the updater (POST /api/update): answers "due" once per night, then remembers it did.
export async function askUpdate(db: Database, now = new Date()): Promise<{ due: boolean; reason: string; version: string | null }> {
  updaterSeenAt = now.getTime()
  let status = await updateStatus(db)
  let answer = decideUpdate({ now, time: status.time, checkedAt: status.checkedAt, requested: status.requested, lastPlayback: lastPlaybackAt() })
  if (answer.due) {
    await put(db, CHECKED_KEY, String(now.getTime()))
    await put(db, REQUESTED_KEY, null)
  }
  return { ...answer, version }
}
