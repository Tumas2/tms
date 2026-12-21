// What plays on this user's other devices, live (app/media/now-playing.ts). One WebSocket per tab, open while
// the tab is shown or something plays here, closed otherwise (a hidden tab pauses it); on (re)connecting TMS
// sends the whole list first. This tab's own player reports through it (or with a POST when it's closed).

import { thisDevice } from './device.tsx'

export interface Remote {
  deviceId: string
  deviceName: string
  itemId: string
  kind: 'podcast' | 'book' | 'video'
  title: string
  href: string
  position: number
  playing: boolean
  speed: number
  at: number
}

export type LocalReport = Omit<Remote, 'deviceId' | 'deviceName' | 'at'>

let socket: WebSocket | null = null
let list: Remote[] = []
let you: string | null = null
// This clock minus TMS's, so positions move on correctly.
let skew = 0
let retry = 2000
let retryTimer: ReturnType<typeof setTimeout> | null = null
let started = false
// Away from home the offline pages have no TMS to connect to: after a few failures without ever connecting, it
// stops trying until the tab is shown again.
let everOpened = false
let failures = 0
let playingHere = false
let lastReport: LocalReport | null = null
const onPause = new Set<() => void>()
const listeners = new Set<(remotes: Remote[]) => void>()

function deviceId(): string | null {
  return thisDevice()?.id ?? null
}

// The other devices' entries.
export function others(): Remote[] {
  let mine = you ?? deviceId()
  return list.filter((entry) => entry.deviceId !== mine)
}

// When a remote entry was reported, on this device's clock.
export function reportedAt(entry: Remote): number {
  return entry.at + skew
}

// Where a remote entry is now: it moves on while playing.
export function livePosition(entry: Remote): number {
  if (!entry.playing) return entry.position
  return entry.position + Math.max(0, (Date.now() - skew - entry.at) / 1000) * entry.speed
}

export function subscribeNow(signal: AbortSignal, listener: (remotes: Remote[]) => void) {
  if (typeof window === 'undefined') return
  listeners.add(listener)
  signal.addEventListener('abort', () => listeners.delete(listener))
  startNow()
}

function tell() {
  let remotes = others()
  for (let listener of listeners) listener(remotes)
}

function wanted(): boolean {
  return document.visibilityState === 'visible' || playingHere
}

function open() {
  if (socket || !wanted()) return
  let id = deviceId()
  let url = new URL('/api/now-playing/live', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  if (id) url.searchParams.set('device', id)
  let ws = new WebSocket(url)
  socket = ws
  ws.addEventListener('open', () => {
    everOpened = true
    failures = 0
    retry = 2000
    if (lastReport) send({ type: 'report', entry: lastReport })
  })
  ws.addEventListener('message', (event) => {
    let message: { type: string; list?: Remote[]; you?: string | null; now?: number }
    try {
      message = JSON.parse(String(event.data))
    } catch {
      return
    }
    if (message.type === 'now') {
      list = message.list ?? []
      you = message.you ?? you
      if (message.now) skew = Date.now() - message.now
      tell()
    } else if (message.type === 'pause') for (let handler of onPause) handler()
  })
  ws.addEventListener('close', () => {
    if (socket === ws) socket = null
    if (!everOpened && ++failures >= 3) return
    // Still wanted (a dropped connection, TMS restarting): again in a while.
    if (wanted() && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = null
        open()
      }, retry)
      retry = Math.min(retry * 2, 30_000)
    }
  })
}

function close() {
  socket?.close()
  socket = null
}

function send(message: unknown): boolean {
  if (socket?.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify(message))
  return true
}

export function startNow() {
  if (started || typeof window === 'undefined' || typeof WebSocket === 'undefined') return
  started = true
  document.addEventListener('visibilitychange', () => {
    if (!wanted()) return close()
    failures = 0
    open()
  })
  window.addEventListener('pagehide', () => {
    if (playingHere || lastReport) report(null)
  })
  open()
}

// This tab's player: what it plays now, or null when it stopped. Sent through the socket, else with a POST (a
// hidden tab that just paused).
export function report(entry: LocalReport | null) {
  if (typeof window === 'undefined') return
  startNow()
  playingHere = Boolean(entry?.playing)
  lastReport = entry
  if (wanted()) open()
  if (send(entry ? { type: 'report', entry } : { type: 'stop' })) return
  let id = deviceId()
  if (!id) return
  let body = JSON.stringify({ device: id, entry })
  if (navigator.sendBeacon) navigator.sendBeacon('/api/now-playing', new Blob([body], { type: 'application/json' }))
  else void fetch('/api/now-playing', { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {})
  if (!wanted()) close()
}

// "Play here": the other device pauses.
export function pauseOther(otherDeviceId: string) {
  if (!send({ type: 'pause', deviceId: otherDeviceId })) return
}

// What this tab does when another screen pressed "Play here".
export function whenAskedToPause(handler: () => void) {
  onPause.add(handler)
}
