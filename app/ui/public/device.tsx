import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { clientKind } from './client.ts'

// This device (save states are kept per device): a hidden id and a name. The phone app gives
// its own id (Android's, which survives reinstalling), the TV box its own; a browser makes one and
// keeps it in local storage and a cookie (either restores the other; the cookie also tells pages
// built on the server). The first time a device is used, "Is this one of your devices?" names it, or
// lets it take over one it was before (its data was cleared): that one's save states move here.

const KEY = 'tms-device'
const COOKIE = 'tms_device'
// Chrome keeps a cookie at most about 400 days; it's set again on every visit.
const COOKIE_DAYS = 400

export type DeviceKind = 'phone' | 'tablet' | 'computer' | 'box' | 'browser'

export interface ThisDevice {
  id: string
  kind: DeviceKind
  // What to call it if it's new: the phone's own name, the box's, or "Chrome on Windows".
  suggestion: string
}

interface AppInfo {
  device?: { id?: string; name?: string }
  deviceName?: string
  deviceKind?: string
  box?: { device?: { id?: string; name?: string } }
}

function readCookie(): string | null {
  let match = document.cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))
  return match ? decodeURIComponent(match[1]) : null
}

function valid(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9A-Za-z-]{8,64}$/.test(id)
}

function browserName(): string {
  let ua = navigator.userAgent
  let browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser'
  let system = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null
  return system ? `${browser} on ${system}` : browser
}

// crypto.randomUUID only exists on https pages, and TMS is plain http on the home network;
// getRandomValues works everywhere.
function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function remember(id: string) {
  try {
    localStorage.setItem(KEY, id)
  } catch {}
  document.cookie = `${COOKIE}=${encodeURIComponent(id)}; path=/; max-age=${COOKIE_DAYS * 86400}; samesite=lax`
}

// This device's id and kind, made and remembered the first time (browsers).
export function thisDevice(): ThisDevice | null {
  if (typeof window === 'undefined') return null
  let app = (window as { tmsApp?: AppInfo }).tmsApp
  let device: ThisDevice
  if (app?.box) {
    let id = app.box.device?.id
    if (!valid(id)) return null
    device = { id, kind: 'box', suggestion: app.box.device?.name || 'TV' }
  } else if (app?.device && valid(app.device.id)) {
    let found = clientKind()
    let kind: DeviceKind = found === 'tablet' || found === 'computer' ? found : 'phone'
    device = { id: app.device.id, kind, suggestion: app.deviceName || app.device.name || 'Phone' }
  } else {
    let id: string | null = null
    try {
      id = localStorage.getItem(KEY)
    } catch {}
    if (!valid(id)) id = readCookie()
    if (!valid(id)) id = `web-${randomHex(16)}`
    device = { id, kind: 'browser', suggestion: browserName() }
  }
  remember(device.id)
  return device
}

// Takes over another device id (a browser picking the device it was before): only browsers can, the
// app's and box's ids are their own.
function adopt(id: string) {
  remember(id)
}

interface KnownDevice {
  id: string
  name: string
  kind: DeviceKind
  lastSeen: number
  states: number
}

const KIND_LABEL: Record<DeviceKind, string> = { phone: 'Phone', tablet: 'Tablet', computer: 'Computer', box: 'TMS box', browser: 'Browser' }

function ago(time: number): string {
  let days = Math.round((Date.now() - time) / 86_400_000)
  if (days < 1) return 'today'
  if (days === 1) return 'yesterday'
  return days < 60 ? `${days} days ago` : `${Math.round(days / 30)} months ago`
}

// The TMS app tells TMS what it runs on and which profile rules it uses, shown in
// Manage › Devices: once per app session, and once the device has a name.
async function reportFacts(saveUrl: string, id: string) {
  let profile = typeof window === 'undefined' ? undefined : (window as { tmsApp?: { profile?: () => Promise<unknown> } }).tmsApp?.profile
  if (typeof profile !== 'function') return
  try {
    if (sessionStorage.getItem('tms-facts-sent') === id) return
  } catch {}
  let info = await profile().catch(() => null)
  if (!info) return
  let response = await fetch(`${saveUrl.replace('DEVICE', encodeURIComponent(id))}/facts`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(info),
  }).catch(() => null)
  if (response?.ok) {
    try {
      sessionStorage.setItem('tms-facts-sent', id)
    } catch {}
  }
}

// "Is this one of your devices?": on any page, until this device has a name.
export const DeviceSheet = clientEntry(import.meta.url, function DeviceSheet(handle: Handle<{ listUrl: string; saveUrl: string }>) {
  let device: ThisDevice | null = null
  let known: KnownDevice[] = []
  let open = false
  let picked = 'new'
  let name = ''
  let problem: string | null = null
  let busy = false

  if (typeof window !== 'undefined') {
    setTimeout(async () => {
      device = thisDevice()
      if (!device) return
      let response = await fetch(handle.props.listUrl).catch(() => null)
      if (!response?.ok) return
      known = ((await response.json()) as { devices: KnownDevice[] }).devices
      if (known.some((d) => d.id === device!.id)) {
        void reportFacts(handle.props.saveUrl, device.id)
        return
      }
      name = device.suggestion
      open = true
      handle.update()
      setTimeout(() => document.querySelector<HTMLElement>('.device-sheet input')?.focus(), 0)
    }, 0)
  }

  async function save() {
    if (!device || busy) return
    let claim = picked !== 'new' ? picked : null
    if (!claim && !name.trim()) {
      problem = 'Give it a name.'
      handle.update()
      return
    }
    busy = true
    // A browser simply becomes the device it was; the app and box keep their own id and take over
    // the old one's name and states.
    let id = claim && device.kind === 'browser' ? claim : device.id
    if (id !== device.id) adopt(id)
    let body = claim && id !== claim ? { claim } : claim ? null : { name: name.trim(), kind: device.kind }
    let ok = true
    if (body) {
      let response = await fetch(handle.props.saveUrl.replace('DEVICE', encodeURIComponent(id)), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(body),
      }).catch(() => null)
      ok = Boolean(response?.ok)
    }
    busy = false
    if (!ok) {
      problem = "Couldn't save it. Is the server reachable?"
      handle.update()
      return
    }
    open = false
    handle.update()
    void reportFacts(handle.props.saveUrl, id)
    // Pages built on the server show this device's things from its cookie.
    if (id !== device.id) location.reload()
  }

  return () => {
    if (!open || !device) return null
    let others = known.filter((d) => d.id !== device!.id)
    return (
      <div class="sheet-backdrop device-sheet">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="This device">
          <h2>{others.length > 0 ? 'Is this one of your devices?' : 'What should this device be called?'}</h2>
          <p class="muted">
            TMS keeps save states per device.{' '}
            {others.length > 0 ? "Pick this one if it's been here before, to get its things back." : 'They show under this name on your other devices.'}
          </p>
          <div class="device-choices" role="radiogroup" aria-label="Devices">
            {others.map((d) => (
              <label class={picked === d.id ? 'device-choice picked' : 'device-choice'}>
                <input
                  type="radio"
                  name="device"
                  checked={picked === d.id}
                  mix={on('change', () => {
                    picked = d.id
                    handle.update()
                  })}
                />
                <span>
                  <strong>{d.name}</strong>
                  <span class="muted">
                    {KIND_LABEL[d.kind] ?? 'Device'} · last seen {ago(d.lastSeen)} · {d.states === 1 ? '1 save state' : `${d.states} save states`}
                  </span>
                </span>
              </label>
            ))}
            <label class={picked === 'new' ? 'device-choice picked' : 'device-choice'}>
              {others.length > 0 && (
                <input
                  type="radio"
                  name="device"
                  checked={picked === 'new'}
                  mix={on('change', () => {
                    picked = 'new'
                    handle.update()
                  })}
                />
              )}
              <span>
                <strong>{others.length > 0 ? 'A new device, called' : 'Name'}</strong>
                <input
                  value={name}
                  aria-label="Name"
                  maxLength={60}
                  mix={[
                    on('input', (event) => {
                      name = (event.currentTarget as HTMLInputElement).value
                      picked = 'new'
                      // Drawn with value={name}: without redrawing, Remix puts the old text back.
                      handle.update()
                    }),
                    on('keydown', (event) => {
                      if (event.key === 'Enter') void save()
                    }),
                  ]}
                />
              </span>
            </label>
          </div>
          {problem && <p class="error">{problem}</p>}
          <p class="muted">Rename it later, or delete old devices, in Manage › Devices.</p>
          <div class="sheet-buttons">
            <button type="button" class="primary" disabled={busy} mix={on('click', () => void save())}>
              Continue
            </button>
          </div>
        </div>
      </div>
    )
  }
})
