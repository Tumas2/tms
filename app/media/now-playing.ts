import type * as http from 'node:http'
import type { Database } from 'remix/data-table'
import { WebSocketServer } from 'ws'
import type { WebSocket } from 'ws'

import { currentDeviceId, isDeviceId } from '../data/devices.ts'
import { devices, users } from '../data/tables.ts'
import { currentUser } from '../middleware/user.ts'

// What's playing where, live. Each player reports
// what it plays: at once on play, pause, seek and speed changes, and now and then while playing. TMS keeps it in
// memory per user and device, and every open tab of that user hears each change through a WebSocket
// (/api/now-playing/live), getting the whole list when it connects. A tab only keeps its socket while it's shown
// (or playing). Players without a socket (the phone app's own player, with the screen off) report with
// POST /api/now-playing, and get any "pause" asked of them in the answer. Not music.

export interface NowPlaying {
  deviceId: string
  deviceName: string
  itemId: string
  kind: 'podcast' | 'book' | 'video'
  title: string
  // Where the item's page is.
  href: string
  // Seconds, as of `at` (ms); a playing entry moves on at `speed` from there.
  position: number
  playing: boolean
  speed: number
  at: number
}

export type Report = Omit<NowPlaying, 'deviceId' | 'deviceName' | 'at'>

// A playing entry not heard from for this long has stopped (a closed tab, a phone out of range); a paused one is
// kept a while, so other screens can still say where it was left.
const PLAYING_GONE = 45_000
const PAUSED_GONE = 10 * 60_000

const byUser = new Map<string, Map<string, NowPlaying>>()
interface Listener {
  socket: WebSocket
  userId: string
  deviceId: string | null
}
const listeners = new Set<Listener>()
// "Pause" asked of a device that reports without a socket, handed over with its next report.
const pendingPause = new Map<string, string>()

function key(userId: string, deviceId: string) {
  return `${userId}:${deviceId}`
}

function listFor(userId: string): NowPlaying[] {
  return [...(byUser.get(userId)?.values() ?? [])]
}

function send(socket: WebSocket, message: unknown) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message))
}

function broadcast(userId: string) {
  let list = listFor(userId)
  for (let listener of listeners) if (listener.userId === userId) send(listener.socket, { type: 'now', you: listener.deviceId, list, now: Date.now() })
}

const KINDS = new Set(['podcast', 'book', 'video'])

// Null when the report isn't usable.
export function tidyReport(value: unknown): Report | null {
  let r = value as Record<string, unknown> | null
  if (!r || typeof r.itemId !== 'string' || !KINDS.has(String(r.kind))) return null
  let position = Number(r.position)
  let speed = Number(r.speed ?? 1)
  if (!Number.isFinite(position) || position < 0) return null
  return {
    itemId: r.itemId.slice(0, 64),
    kind: r.kind as Report['kind'],
    title: String(r.title ?? '').slice(0, 300),
    href: typeof r.href === 'string' && r.href.startsWith('/') ? r.href.slice(0, 300) : '/',
    position,
    playing: Boolean(r.playing),
    speed: Number.isFinite(speed) && speed > 0 && speed <= 4 ? speed : 1,
  }
}

export function report(userId: string, deviceId: string, deviceName: string, entry: Report | null) {
  let mine = byUser.get(userId) ?? new Map<string, NowPlaying>()
  byUser.set(userId, mine)
  if (entry) mine.set(deviceId, { ...entry, deviceId, deviceName, at: Date.now() })
  else if (!mine.delete(deviceId)) return
  broadcast(userId)
}

// "Play here": the other device pauses. A socket hears it at once; a phone with the screen off with its next report.
export function askPause(userId: string, deviceId: string) {
  let reached = false
  for (let listener of listeners) {
    if (listener.userId === userId && listener.deviceId === deviceId) {
      send(listener.socket, { type: 'pause' })
      reached = true
    }
  }
  if (!reached) pendingPause.set(key(userId, deviceId), deviceId)
}

export function takePendingPause(userId: string, deviceId: string): boolean {
  return pendingPause.delete(key(userId, deviceId))
}

// The device's name in Manage › Devices, else a guess from the browser.
export async function deviceNameFor(db: Database, deviceId: string, userAgent: string): Promise<string> {
  let device = await db.find(devices, deviceId).catch(() => null)
  if (device?.name) return device.name
  let browser = /Firefox\//.test(userAgent) ? 'Firefox' : /Edg\//.test(userAgent) ? 'Edge' : /Chrome\//.test(userAgent) ? 'Chrome' : /Safari\//.test(userAgent) ? 'Safari' : 'a browser'
  let system = /Android/.test(userAgent) ? 'Android' : /iPhone|iPad/.test(userAgent) ? 'iPhone' : /Windows/.test(userAgent) ? 'Windows' : /Mac OS/.test(userAgent) ? 'Mac' : /Linux/.test(userAgent) ? 'Linux' : ''
  return system ? `${browser} on ${system}` : browser
}

// Forgets what stopped (see PLAYING_GONE), telling those users' tabs.
setInterval(() => {
  let now = Date.now()
  for (let [userId, mine] of byUser) {
    let changed = false
    for (let [deviceId, entry] of mine) {
      if (now - entry.at > (entry.playing ? PLAYING_GONE : PAUSED_GONE)) {
        mine.delete(deviceId)
        changed = true
      }
    }
    if (changed) broadcast(userId)
  }
}, 15_000).unref()

// Closes every open socket, so the server can stop (a socket taken over from HTTP keeps it waiting otherwise: the
// server hangs on "Waiting for graceful termination").
export function closeNowPlaying() {
  for (let listener of listeners) listener.socket.terminate()
  listeners.clear()
}

// The live socket at /api/now-playing/live, on the server's own port. The user is the page's (its cookie) or
// ?user=; the device is ?device= (the page's thisDevice()), else its tms_device cookie.
export function attachNowPlaying(server: http.Server, db: Database) {
  let sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 })
  server.on('upgrade', (request, socket, head) => {
    let url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/api/now-playing/live') return
    void (async () => {
      let cookies = request.headers.cookie ?? null
      let user = (await currentUser(db, cookies)) ?? (await db.find(users, url.searchParams.get('user') ?? '').catch(() => null))
      if (!user) {
        socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n')
        return
      }
      let fake = new Request('http://localhost/', { headers: cookies ? { cookie: cookies } : {} })
      let asked = url.searchParams.get('device')
      let deviceId = (isDeviceId(asked) ? asked : null) ?? currentDeviceId(fake)
      let deviceName = deviceId ? await deviceNameFor(db, deviceId, request.headers['user-agent'] ?? '') : ''
      sockets.handleUpgrade(request, socket, head, (ws) => {
        let listener: Listener = { socket: ws, userId: user.id, deviceId }
        listeners.add(listener)
        send(ws, { type: 'now', you: deviceId, list: listFor(user.id), now: Date.now() })
        ws.on('message', (data) => {
          let message: Record<string, unknown>
          try {
            message = JSON.parse(String(data))
          } catch {
            return
          }
          if (message.type === 'report' && deviceId) report(user.id, deviceId, deviceName, tidyReport(message.entry))
          else if (message.type === 'stop' && deviceId) report(user.id, deviceId, deviceName, null)
          else if (message.type === 'pause' && typeof message.deviceId === 'string') askPause(user.id, message.deviceId)
        })
        ws.on('close', () => listeners.delete(listener))
        ws.on('error', () => listeners.delete(listener))
      })
    })().catch(() => socket.destroy())
  })
}
