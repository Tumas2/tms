import type { Database } from 'remix/data-table'

import { deviceKinds, devices } from './tables.ts'
import type { Device, DeviceKind } from './tables.ts'

// Devices (save states are per device): each makes its own hidden id once and keeps it
// (the app and the box themselves, a browser in local storage and a cookie); TMS keeps its name.

// Ids are made by the devices: letters, digits and dashes only, so one never becomes a path.
export function isDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-Za-z-]{8,64}$/.test(value)
}

export function deviceKind(value: unknown): DeviceKind {
  return deviceKinds.includes(value as DeviceKind) ? (value as DeviceKind) : 'browser'
}

export function tidyName(value: unknown): string | null {
  let name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
  return name || null
}

export async function listDevices(db: Database): Promise<Device[]> {
  return db.findMany(devices, { orderBy: ['last_seen', 'desc'] })
}

// Adds a device, or renames it (and says it was seen).
export async function saveDevice(db: Database, id: string, name: string, kind: DeviceKind): Promise<Device> {
  let now = Date.now()
  let found = await db.find(devices, id)
  if (found) {
    await db.update(devices, id, { name, last_seen: now })
    return { ...found, name, last_seen: now }
  }
  let device: Device = { id, name, kind, created_at: now, last_seen: now, facts: null }
  await db.create(devices, device)
  return device
}

export async function deviceSeen(db: Database, id: string) {
  if (await db.find(devices, id)) await db.update(devices, id, { last_seen: Date.now() })
}

// The cookie a device's pages keep its id in (app/ui/public/device.ts), for pages built on the server.
export const DEVICE_COOKIE = 'tms_device'

export function currentDeviceId(request: Request): string | null {
  let match = (request.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${DEVICE_COOKIE}=([^;]+)`))
  let id = match ? decodeURIComponent(match[1]) : null
  return isDeviceId(id) ? id : null
}

// What the app reports about the device: its facts (os, arch, display, gpu…) and
// which profile rules apply. Kept as given, small and only known keys, for Manage › Devices.
export interface DeviceFacts {
  facts: Record<string, string>
  profile: { version: number; applied: string[] }
  at: number
}

export function tidyFacts(value: unknown): DeviceFacts | null {
  let body = value as { facts?: unknown; profile?: { version?: unknown; applied?: unknown } } | null
  if (!body || typeof body.facts !== 'object' || !body.facts) return null
  let facts: Record<string, string> = {}
  for (let [key, v] of Object.entries(body.facts as Record<string, unknown>).slice(0, 20)) {
    if (/^[a-z_]{1,24}$/.test(key) && typeof v === 'string') facts[key] = v.slice(0, 80)
  }
  let applied = Array.isArray(body.profile?.applied) ? body.profile.applied.filter((a): a is string => typeof a === 'string').map((a) => a.slice(0, 60)).slice(0, 50) : []
  let version = typeof body.profile?.version === 'number' ? body.profile.version : 0
  return { facts, profile: { version, applied }, at: Date.now() }
}

export async function saveDeviceFacts(db: Database, id: string, facts: DeviceFacts): Promise<boolean> {
  if (!(await db.find(devices, id))) return false
  await db.update(devices, id, { facts: JSON.stringify(facts), last_seen: Date.now() })
  return true
}

export function readFacts(device: Device): DeviceFacts | null {
  try {
    return device.facts ? (JSON.parse(device.facts) as DeviceFacts) : null
  } catch {
    return null
  }
}

