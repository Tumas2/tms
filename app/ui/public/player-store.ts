// The one audio player for the whole visit. It isn't part of any page, so moving between pages
// (Remix updates pages in place) doesn't stop it. The play page shows full controls and every
// page shows a small bar (see player-ui.tsx); both read and drive this.

import { livePosition, pauseOther, report as reportNowPlaying, reportedAt, subscribeNow, whenAskedToPause } from './now-playing.ts'
import type { Remote } from './now-playing.ts'

export interface AudioSession {
  itemId: string
  title: string
  // Author or podcast name.
  subtitle: string | null
  // Image URL for the cover; missing in sessions saved before covers were added.
  cover?: string | null
  // Podcast episodes use Up next; books don't.
  kind?: 'podcast' | 'book' | 'song'
  itemHref: string
  watchHref: string
  // The item's files in order; they play one after another as one timeline.
  parts: { src: string; duration: number }[]
  // Seconds from the start of the whole item.
  // songId: in a mix, the song each chapter is.
  chapters: { start: number; title: string; songId?: string }[]
  startPosition: number
  // Where to save progress; null when no user is picked.
  progressUrl: string | null
  // Whose progress it is (the phone app's player saves it itself). Missing in older sessions.
  userId?: string | null
  // Started from a chapter link or "from the start": jump there even if this item is already playing.
  restart: boolean
  // Plays when this one ends (the next episode in Up next).
  nextItemId: string | null
  // Songs: the list they play from (the server picks the next song).
  music?: { label: string; href: string | null; shuffle: boolean; repeat: 'off' | 'all' | 'one' }
  // Away from home, a list played as one session in the app's player: each song a part and a chapter.
  mix?: boolean
}

// One episode in a user's Up next, for the queue panel.
export interface QueueEntry {
  itemId: string
  title: string
  podcast: string | null
  podcastHref: string | null
  cover: string | null
  duration: number | null
  // Where they are in it (0 when not started).
  position: number
  downloaded: boolean
}

// Pauses after some listening time, at the end of the chapter, or at the end of the item.
export type SleepTimer = { kind: 'off' } | { kind: 'minutes'; left: number } | { kind: 'chapter'; chapter: number } | { kind: 'end' }

export interface PlayerState {
  sleep: SleepTimer
  session: AudioSession | null
  // The current user's Up next; null until loaded.
  queue: QueueEntry[] | null
  // Goes up each time the player changed Up next on the server (started, finished or removed an
  // episode), so pages showing the queue can refresh.
  queueChanges: number
  position: number
  total: number
  playing: boolean
  speed: number
  chapter: number
  // Why the item can't play (the file wouldn't load), or null.
  error: string | null
  // The position moved because another device got further (catchUp), until it's dismissed.
  caughtUp: CaughtUp | null
  // Another device playing (or paused on) this item right now, newest first (now-playing.ts).
  elsewhere: Remote | null
  // 0–1, and muted (the browser's player; the phone and the box use their own volume buttons).
  volume: number
  muted: boolean
}

// Another device listened on: from where this tab was, to where TMS
// says the item is now, saved there at `at`.
export interface CaughtUp {
  itemId: string
  from: number
  to: number
  at: number
}

// What's loaded, kept per tab (sessionStorage): a reload brings the bar back, a new tab, a new window or
// the app opened again doesn't (a fresh start shows no player bar).
const SAVED = 'tms-player'

// The phone app's own player (tmsApp.audio, Android): it plays the parts as one book in a media
// service, so the lock screen and the notification have controls, chapters go on with the screen off
// and the app isn't closed while playing. It saves progress itself (the page can
// be frozen); this page drives it and follows its 'tms-audio' events.
interface NativeAudio {
  play(options: { session: Omit<AudioSession, 'subtitle'> & { subtitle?: string }; autoplay: boolean; speed: number }): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  seek(position: number, play?: boolean): Promise<void>
  setSpeed(rate: number): Promise<void>
  stop(): Promise<void>
  sleep(timer: { kind: 'off' | 'minutes' | 'chapter' | 'end'; minutes?: number }): Promise<void>
  state(): Promise<{ itemId: string; position: number; total: number; playing: boolean; speed: number } | null>
}
interface NativeAudioEvent {
  type: 'state' | 'chapter' | 'ended' | 'error'
  itemId: string
  position?: number
  playing?: boolean
  speed?: number
  message?: string
}

function nativeAudio(): NativeAudio | null {
  if (typeof window === 'undefined') return null
  let app = (window as { tmsApp?: { audio?: Partial<NativeAudio> } }).tmsApp?.audio
  return typeof app?.play === 'function' ? (app as NativeAudio) : null
}

// The loaded item plays in the app (tmsApp.audio), and where it is there.
let native = false
let nativePosition = 0
let nativeListening = false

function listenToNative() {
  if (nativeListening || typeof window === 'undefined') return
  nativeListening = true
  window.addEventListener('tms-audio', (event) => {
    let detail = (event as CustomEvent<NativeAudioEvent>).detail
    if (!native || !session) return
    // Songs: the app's player moves on to the next song by itself (it asks /music/next, so it goes on with the
    // screen off); the page follows it to the song it's on now.
    if (detail.itemId !== session.itemId) {
      if (session.kind === 'song' && detail.type !== 'ended') void followNativeSong(detail.itemId)
      return
    }
    if (detail.type === 'state') {
      if (typeof detail.position === 'number') nativePosition = detail.position
      if (typeof detail.playing === 'boolean') playing = detail.playing
      if (typeof detail.speed === 'number') speed = detail.speed
      remember()
    } else if (detail.type === 'error') {
      error = detail.message || cantPlay()
      playing = false
    } else if (detail.type === 'ended') {
      playing = false
      nativePosition = total
      return finished()
    }
    emit()
  })
}

// Addresses the app can fetch from outside the page.
function absolute(url: string | null | undefined): string | null {
  return url ? new URL(url, location.href).href : null
}

async function startNative(app: NativeAudio, next: AudioSession, autoplay: boolean) {
  listenToNative()
  native = true
  nativePosition = next.startPosition
  // Already playing in the app (the page was reloaded, or came back): follow it, don't start again.
  let now = await app.state().catch(() => null)
  if (now && now.itemId === next.itemId && !next.restart) {
    nativePosition = now.position
    playing = now.playing
    return emit()
  }
  let forApp = {
    ...next,
    // Left out rather than null (Android's JSON reader turned null into the word "null").
    subtitle: next.subtitle ?? undefined,
    cover: absolute(next.cover),
    // Songs: where the app's player asks for the next and the previous song itself.
    musicUrls: next.kind === 'song' && next.music && !next.mix && !awayFromHome() ? { next: absolute('/music/next'), previous: absolute('/music/previous') } : undefined,
    progressUrl: absolute(next.progressUrl),
    parts: next.parts.map((p) => ({ ...p, src: absolute(p.src)! })),
  }
  try {
    await app.play({ session: forApp, autoplay, speed })
    playing = autoplay
  } catch (problem) {
    error = typeof problem === 'string' ? problem : (problem as Error).message || cantPlay()
    playing = false
  }
  emit()
}

let audio: HTMLAudioElement | null = null
let session: AudioSession | null = null
let part = 0
let offsets: number[] = []
let total = 0
let playing = false
let speed = readSpeed()
let lastSaved = -1
let lastRemembered = 0
let queue: QueueEntry[] | null = null
let queueChanges = 0
let sleep: SleepTimer = { kind: 'off' }
let sleepTick: ReturnType<typeof setInterval> | null = null
let error: string | null = null
// The last item from before a full page load has been dealt with (restored, or kept in the queue).
let restored = false
const listeners = new Set<(state: PlayerState) => void>()

function readSpeed(): number {
  try {
    return Number(localStorage.getItem('tms-speed')) || 1
  } catch {
    return 1
  }
}

// The volume, remembered on this device,
// apart from videos' (watch/public/player.tsx).
const VOLUME_KEY = 'tms-volume-audio'
let volume = 1
let muted = false
try {
  let saved = JSON.parse(globalThis.localStorage?.getItem(VOLUME_KEY) ?? 'null') as { volume?: number; muted?: boolean } | null
  if (saved && typeof saved.volume === 'number') volume = Math.min(1, Math.max(0, saved.volume))
  muted = Boolean(saved?.muted)
} catch {}

function keepVolume() {
  if (audio) {
    audio.volume = volume
    audio.muted = muted
  }
  try {
    localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume, muted }))
  } catch {}
  emit()
}

export function setVolume(value: number) {
  volume = Math.min(1, Math.max(0, value))
  // Turning it up unmutes.
  if (volume > 0) muted = false
  keepVolume()
}

export function toggleMute() {
  muted = !muted
  // Unmuting at 0 would stay silent.
  if (!muted && volume === 0) volume = 0.5
  keepVolume()
}

function element(): HTMLAudioElement {
  if (audio) return audio
  audio = new Audio()
  audio.volume = volume
  audio.muted = muted
  audio.preload = 'metadata'
  audio.addEventListener('timeupdate', () => {
    if (sleep.kind === 'chapter' && getState().chapter > sleep.chapter) {
      sleep = { kind: 'off' }
      audio?.pause()
    }
    saveProgress(false)
    if (playing && Date.now() - lastReportedAt > 15_000) reportHere()
    remember()
    emit()
  })
  audio.addEventListener('error', () => {
    error = cantPlay()
    playing = false
    emit()
  })
  audio.addEventListener('playing', () => {
    if (error) {
      error = null
      emit()
    }
  })
  audio.addEventListener('seeked', () => reportHere())
  audio.addEventListener('play', () => {
    playing = true
    tickWhileElsewhere()
    reportHere()
    emit()
  })
  audio.addEventListener('pause', () => {
    playing = false
    reportHere()
    saveProgress(true)
    remember(true)
    emit()
  })
  audio.addEventListener('ended', () => {
    if (session && part + 1 < session.parts.length) return seek(offsets[part + 1], true)
    saveProgress(true, true)
    finished()
  })
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveProgress(true))
  window.addEventListener('pagehide', () => saveProgress(true))
  return audio
}

// The item played to its end: the sleep timer's "end of the item", or the next episode in Up next.
function finished() {
  if (sleep.kind === 'end') {
    sleep = { kind: 'off' }
    return emit()
  }
  // Songs: the server says what plays next (the queue, the list, repeat). The app's own player asks it
  // itself, so the page only follows (see listenToNative).
  if (session?.kind === 'song' && (session.mix || (native && session.music && !awayFromHome()))) return emit()
  if (session?.kind === 'song') return void musicStep('next', { ended: true })
  let next = session?.nextItemId
  if (next) void playItem(next, { autoplay: true })
  emit()
}

// --- Music: the server keeps the list, the queue, shuffle and repeat ---

// The app's player went on to another song by itself: show that one (it's already playing there).
let following: string | null = null
async function followNativeSong(itemId: string) {
  if (following === itemId) return
  following = itemId
  let response = await fetch(`/watch/${itemId}/session`, { cache: 'no-store' }).catch(() => null)
  following = null
  if (!response?.ok || session?.itemId === itemId) return
  // Not restarted: startNative sees the app already has it and follows.
  start((await response.json()) as AudioSession, { autoplay: false })
  musicChanges++
  emit()
}

async function musicRequest(url: string, fields: Record<string, string> = {}): Promise<AudioSession | null> {
  let body = new FormData()
  for (let [key, value] of Object.entries(fields)) body.set(key, value)
  let response = await fetch(url, { method: 'POST', body }).catch(() => null)
  if (!response || response.status === 204 || !response.ok) return null
  let next = (await response.json()) as AudioSession
  // Away from home in the app: the list from this song on, as one mix the app's player can play by itself.
  if (awayFromHome() && nativeAudio() && next.kind === 'song') {
    let mix = await fetch('/music/mix', { method: 'POST', body: new FormData() }).catch(() => null)
    if (mix?.ok && mix.status !== 204) return (await mix.json()) as AudioSession
  }
  return next
}

// The app's offline pages (no server): window.tmsApp.offline is there only on them.
function awayFromHome(): boolean {
  return typeof window !== 'undefined' && Boolean((window as { tmsApp?: { offline?: unknown } }).tmsApp?.offline)
}

// Plays a list (all music, an album, an artist…): from a song of it or its start, shuffled or not.
export async function playMusic(list: string, options: { songId?: string; shuffle?: boolean } = {}) {
  let next = await musicRequest('/music/play', { list, song: options.songId ?? '', shuffle: options.shuffle ? 'yes' : '' })
  if (next) start({ ...next, restart: true }, { autoplay: true })
  musicChanges++
  emit()
}

// The next or previous song. Previous goes back to the start of the song first, as music players do.
export async function musicStep(direction: 'next' | 'previous', options: { ended?: boolean } = {}) {
  // A mix: its songs are its chapters.
  if (session?.mix) {
    if (options.ended) return
    let starts = session.chapters.map((chapter) => chapter.start)
    let now = currentPosition()
    let at = starts.findLastIndex((start) => start <= now + 0.5)
    if (direction === 'next') return at + 1 < starts.length ? seek(starts[at + 1]) : undefined
    return seek(now - (starts[at] ?? 0) > 3 || at <= 0 ? (starts[at] ?? 0) : starts[at - 1])
  }
  if (direction === 'previous' && currentPosition() > 3) return seek(0)
  let next = await musicRequest(direction === 'next' ? '/music/next' : '/music/previous', { ended: options.ended ? 'yes' : '' })
  if (next) start({ ...next, restart: true }, { autoplay: true })
  else if (options.ended) {
    // The end of the list: stopped at the start of the last song.
    playing = false
    seek(0, false)
  }
  musicChanges++
  emit()
}

// Shuffle on (pressed again: a new order) or off; repeat off, all or one.
export async function musicMode(change: { shuffle?: boolean; repeat?: 'off' | 'all' | 'one' }) {
  if (session?.music) session = { ...session, music: { ...session.music, ...change } }
  emit()
  let body = new FormData()
  if (change.shuffle !== undefined) body.set('shuffle', change.shuffle ? 'yes' : 'no')
  if (change.repeat) body.set('repeat', change.repeat)
  await fetch('/music/mode', { method: 'POST', body }).catch(() => null)
  musicChanges++
  emit()
}

// Picks up the music where it was left (here or on another device).
export async function continueMusic() {
  let next = await musicRequest('/music/continue')
  if (next) start({ ...next, restart: true }, { autoplay: true })
  musicChanges++
  emit()
}

// Jumps to a song further down the list (its place in the list's order).
export async function playMusicAt(at: number) {
  let next = await musicRequest('/music/jump', { at: String(at) })
  if (next) start({ ...next, restart: true }, { autoplay: true })
  musicChanges++
  emit()
}

// Plays a song from the music queue now.
export async function playQueuedSong(queueId: string) {
  let next = await musicRequest(`/music/queue/${queueId}/play`)
  if (next) start({ ...next, restart: true }, { autoplay: true })
  musicChanges++
  emit()
}

// Goes up whenever the music queue or list changed here, so the queue panel loads it again.
let musicChanges = 0
export function getMusicChanges(): number {
  return musicChanges
}
export function noteMusicChange() {
  musicChanges++
  emit()
}

export function getState(): PlayerState {
  // Playing on another device while paused here: its live position is the one to show.
  let position = elsewhere?.playing && !playing && session && elsewhere.itemId === session.itemId ? Math.min(livePosition(elsewhere), total || Infinity) : currentPosition()
  let chapter = -1
  session?.chapters.forEach((c, i) => {
    if (c.start <= position + 0.5) chapter = i
  })
  return { sleep, session, queue, queueChanges, position, total, playing, speed, chapter, error, caughtUp, elsewhere, volume, muted }
}

// A podcast episode that isn't downloaded streams from the podcast's own site, which can refuse it
// (e.g. a Patreon feed after unsubscribing). Anything else is a file on this server.
function cantPlay(): string {
  let src = session?.parts[part]?.src ?? ''
  let elsewhere = /^https?:/i.test(src) && !src.startsWith(location.origin)
  return session?.kind === 'podcast' && elsewhere
    ? "Can't play this episode. It isn't downloaded, and the podcast's site didn't allow it (for example, a Patreon you're not subscribed to)."
    : "Can't play this. The file couldn't be loaded."
}

// --- Following other devices (like Pocket Casts, a tab left open catches up with what was
// listened to on the phone). When the tab comes back into view, and every minute while it's open, a paused podcast
// or book asks TMS where it is now; if another device saved it since this tab did, the tab moves there and says
// so. A playing tab is the one in use and is left alone; newest wins, as on the server. Not songs.

let caughtUp: CaughtUp | null = null
// When this tab last told TMS the position (or loaded it from TMS).
let lastSavedAt = 0
let checking = false

async function catchUp() {
  let current = session
  if (!current || checking || native || playing || current.kind === 'song' || current.mix || !current.progressUrl) return
  if (document.visibilityState !== 'visible') return
  checking = true
  try {
    let response = await fetch(current.progressUrl, { cache: 'no-store' }).catch(() => null)
    if (!response?.ok || session !== current || playing) return
    let now = (await response.json()) as { position: number; updatedAt: number } | null
    if (!now || now.updatedAt <= lastSavedAt + 1000) return
    let from = currentPosition()
    lastSavedAt = now.updatedAt
    // This tab's own last save is within about 10 seconds of where it is.
    if (Math.abs(now.position - from) < 15) return
    lastSaved = now.position
    caughtUp = { itemId: current.itemId, from, to: now.position, at: now.updatedAt }
    seek(now.position, false)
    remember(true)
  } finally {
    checking = false
  }
}

// Live (now-playing.ts): another device's reports for this item move a paused player here along with it.
let elsewhere: Remote | null = null
// Moves made to follow another device aren't reported back (its seek events come a moment later).
let quietUntil = 0

function followLive(remotes: Remote[]) {
  let here = session
  let found = here ? (remotes.filter((r) => r.itemId === here.itemId).sort((a, b) => b.at - a.at)[0] ?? null) : null
  elsewhere = found
  tickWhileElsewhere()
  if (!here || !found || playing || here.kind === 'song' || here.mix || found.kind === 'video') return emit()
  // While it plays there, this player isn't moved: the position shown here follows it live (getState). Once it
  // stops there, this player moves to where it stopped, once, but only if that's newer than what was last done
  // here: a device paused a while ago isn't news (paused here at 39:36, the phone's old
  // pause at 26:11 pulled it back).
  if (!found.playing && reportedAt(found) > Math.max(lastReportedAt, lastSavedAt)) {
    let to = found.position
    let from = currentPosition()
    if (Math.abs(to - from) >= 5) {
      caughtUp = { itemId: here.itemId, from: caughtUp?.itemId === here.itemId ? caughtUp.from : from, to, at: found.at }
      lastSaved = to
      lastSavedAt = Date.now()
      quietUntil = Date.now() + 2000
      seek(to, false)
    }
  }
  emit()
}

// Redraws every second while another device plays the item loaded here and this one is paused, so the shown
// position moves along live (as on the item's page).
let ticker: ReturnType<typeof setInterval> | null = null
function tickWhileElsewhere() {
  let wanted = Boolean(elsewhere?.playing && !playing)
  if (wanted && !ticker) ticker = setInterval(() => emit(), 1000)
  if (!wanted && ticker) {
    clearInterval(ticker)
    ticker = null
  }
}

// What this tab plays, for the other screens. Not songs or mixes; the phone app's own player reports itself.
let lastReportedAt = 0
function reportHere() {
  if (Date.now() < quietUntil || native || !session || session.kind === 'song' || session.mix) return
  lastReportedAt = Date.now()
  reportNowPlaying({
    itemId: session.itemId,
    kind: session.kind === 'podcast' ? 'podcast' : 'book',
    title: session.title,
    href: session.watchHref,
    position: currentPosition(),
    playing,
    speed,
  })
}

// "Play here" on this screen: the other device pauses, and this one carries on from where it is.
export function playHere() {
  let other = elsewhere
  if (!other) return toggle()
  pauseOther(other.deviceId)
  caughtUp = null
  seek(livePosition(other), true)
}

let followingDevices = false
function followOtherDevices() {
  if (followingDevices || typeof window === 'undefined') return
  followingDevices = true
  subscribeNow(new AbortController().signal, followLive)
  // Another screen pressed "Play here".
  whenAskedToPause(() => {
    if (playing) pause()
  })
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void catchUp())
  setInterval(() => void catchUp(), 60_000)
}

// "Go back": where this tab was, saved as the newest.
export function undoCatchUp() {
  if (!caughtUp) return
  let { from } = caughtUp
  caughtUp = null
  seek(from, false)
  saveProgress(true)
}

export function dismissCatchUp() {
  caughtUp = null
  emit()
}

function currentPosition(): number {
  if (!session) return 0
  if (native) return nativePosition
  return (offsets[part] ?? 0) + (audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0)
}

function emit() {
  // Every change of playing (here, or in the phone app's own player) passes here.
  tickWhileElsewhere()
  let state = getState()
  for (let listener of listeners) listener(state)
}

// Calls the listener on every change until the signal aborts. Does nothing on the server.
export function subscribe(signal: AbortSignal, listener: (state: PlayerState) => void) {
  if (typeof window === 'undefined') return
  listeners.add(listener)
  signal.addEventListener('abort', () => listeners.delete(listener))
}

// Starts (or keeps) playing an item. An item that's already loaded keeps going where it is,
// unless the session asks to restart (chapter link, "from the start").
export function start(next: AudioSession, options: { autoplay: boolean }) {
  if (session?.itemId === next.itemId && !next.restart) {
    // Newer details (e.g. Up next changed) without interrupting playback.
    // Coming back to the play page of a paused item doesn't start it again.
    session = { ...next }
    return emit()
  }
  // What played before: the loaded item, or after a full page load the one from before it.
  let previous = session?.itemId ?? null
  if (!session && !restored && typeof window !== 'undefined') {
    restored = true
    previous = readSaved()?.itemId ?? null
  }
  saveProgress(true)
  // Starting an episode puts it at the top of Up next, with the one before it right after (unless
  // finished). Restoring the bar after a reload (not playing) isn't a start.
  if (next.kind === 'podcast' && next.progressUrl && options.autoplay) void markStarted(next.itemId, previous)
  session = next
  error = null
  part = -1
  offsets = next.parts.map((_, i) => next.parts.slice(0, i).reduce((sum, p) => sum + p.duration, 0))
  total = next.parts.reduce((sum, p) => sum + p.duration, 0)
  lastSaved = -1
  // The start position came from TMS just now.
  lastSavedAt = Date.now()
  caughtUp = null
  followOtherDevices()
  remember(true)
  let app = nativeAudio()
  if (app) {
    audio?.pause()
    return void startNative(app, next, options.autoplay)
  }
  native = false
  seek(next.startPosition, options.autoplay)
}

// Queue requests run one after another, so an older answer never overwrites a newer change.
let queueChain: Promise<unknown> = Promise.resolve()
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  let run = queueChain.then(task, task)
  queueChain = run.catch(() => {})
  return run
}

function markStarted(itemId: string, previous: string | null) {
  return inOrder(async () => {
    let body = new FormData()
    if (previous) body.set('previous', previous)
    let response = await fetch(`/up-next/${itemId}/play`, { method: 'POST', body }).catch(() => null)
    if (!response?.ok) return
    setQueue((await response.json()) as QueueEntry[])
    queueChanges++
    emit()
  })
}

// A fresh queue from the server; the player plays on from it as it is now.
function setQueue(next: QueueEntry[]) {
  queue = next
  if (session?.kind === 'podcast') session = { ...session, nextItemId: nextAfter(session.itemId) }
}

// Loads the current user's Up next for the queue panel.
export function refreshQueue() {
  return inOrder(async () => {
    let response = await fetch('/up-next/list', { cache: 'no-store' }).catch(() => null)
    if (!response?.ok) return
    // The queue may have changed on a page (added, cleared, reordered).
    setQueue((await response.json()) as QueueEntry[])
    emit()
  })
}

// Takes an episode out of Up next (from the queue panel).
export async function removeFromQueue(itemId: string) {
  if (queue) queue = queue.filter((entry) => entry.itemId !== itemId)
  if (session?.nextItemId === itemId) session = { ...session, nextItemId: nextAfter(session.itemId) }
  emit()
  await inOrder(() => fetch(`/up-next/${itemId}/remove`, { method: 'POST', body: new FormData() }).catch(() => null))
  await refreshQueue()
  queueChanges++
  emit()
}

function nextAfter(itemId: string): string | null {
  if (!queue) return null
  let at = queue.findIndex((entry) => entry.itemId === itemId)
  return at >= 0 ? (queue[at + 1]?.itemId ?? null) : null
}

// Sets the sleep timer. Minutes count listening time only (paused time doesn't count).
export function setSleep(choice: 'off' | 'chapter' | 'end' | number) {
  // The app's player keeps the timer itself (this page may be frozen); the page counts down to show it.
  if (native) void nativeAudio()?.sleep(typeof choice === 'number' ? { kind: 'minutes', minutes: choice } : { kind: choice }).catch(() => {})
  if (sleepTick) clearInterval(sleepTick)
  sleepTick = null
  if (choice === 'off') sleep = { kind: 'off' }
  else if (choice === 'chapter') sleep = { kind: 'chapter', chapter: getState().chapter }
  else if (choice === 'end') sleep = { kind: 'end' }
  else {
    sleep = { kind: 'minutes', left: choice * 60 }
    sleepTick = setInterval(() => {
      if (sleep.kind !== 'minutes') return
      if (!playing) return
      sleep = { kind: 'minutes', left: sleep.left - 1 }
      if (sleep.left <= 0) {
        sleep = { kind: 'off' }
        if (sleepTick) clearInterval(sleepTick)
        sleepTick = null
        if (!native) audio?.pause()
      }
      emit()
    }, 1000)
  }
  emit()
}

// Loads an item by id from the server, e.g. the next episode in Up next.
export async function playItem(itemId: string, options: { autoplay: boolean; at?: number }) {
  let url = `/watch/${itemId}/session${options.at ? `?t=${Math.floor(options.at)}` : ''}`
  let response = await fetch(url, { cache: 'no-store' }).catch(() => null)
  if (!response?.ok) return
  start((await response.json()) as AudioSession, options)
}

// Jumps to a point in the whole item, switching files when needed.
export function seek(seconds: number, play = playing) {
  if (!session) return
  let target = total > 0 ? Math.min(Math.max(0, seconds), Math.max(0, total - 0.5)) : Math.max(0, seconds)
  if (native) {
    nativePosition = target
    playing = play
    void nativeAudio()?.seek(target, play).catch(() => {})
    return emit()
  }
  let media = element()
  let next = Math.max(0, offsets.findLastIndex((offset) => offset <= target))
  let local = target - offsets[next]
  if (next !== part) {
    part = next
    error = null
    media.src = session.parts[part].src
    media.addEventListener(
      'loadedmetadata',
      () => {
        // A single file's real length is known once it loads (feeds don't always say).
        if (session?.parts.length === 1 && Number.isFinite(media.duration) && media.duration > 0) total = media.duration
        media.currentTime = local
        media.playbackRate = speed
        if (play) media.play().catch(() => emit())
        emit()
      },
      { once: true },
    )
    media.load()
  } else {
    media.currentTime = local
    if (play) media.play().catch(() => emit())
  }
  emit()
}

export function toggle() {
  caughtUp = null
  if (!session) return
  if (native) {
    let app = nativeAudio()
    void (playing ? app?.pause() : app?.resume())?.catch(() => {})
    playing = !playing
    return emit()
  }
  let media = element()
  if (playing) media.pause()
  else media.play().catch(() => emit())
}

export function pause() {
  if (native && playing) {
    void nativeAudio()?.pause().catch(() => {})
    playing = false
    return emit()
  }
  audio?.pause()
}

export function skip(seconds: number) {
  seek(currentPosition() + seconds)
}

export function setSpeed(value: number) {
  speed = value
  if (audio) audio.playbackRate = value
  reportHere()
  if (native) void nativeAudio()?.setSpeed(value).catch(() => {})
  try {
    localStorage.setItem('tms-speed', String(value))
  } catch {}
  emit()
}

// Closes the player: stops and forgets the item.
export function close() {
  saveProgress(true)
  if (!native && session && session.kind !== 'song' && !session.mix) reportNowPlaying(null)
  if (native) void nativeAudio()?.stop().catch(() => {})
  native = false
  audio?.pause()
  audio?.removeAttribute('src')
  session = null
  try {
    sessionStorage.removeItem(SAVED)
  } catch {}
  emit()
}

function saveProgress(force: boolean, ended = false) {
  // The app's player saves it itself.
  if (native || !session?.progressUrl || !audio) return
  let at = currentPosition()
  if (!force && Math.abs(at - lastSaved) < 10) return
  // Leaving a paused tab: nothing new to save, and saving again would make this spot the newest, over another
  // device that listened on since.
  if (force && !ended && !playing && Math.abs(at - lastSaved) < 1) return
  lastSaved = at
  lastSavedAt = Date.now()
  let body = new FormData()
  body.set('position', String(at))
  body.set('duration', String(total))
  if (ended) body.set('ended', 'yes')
  if (force && document.visibilityState === 'hidden') navigator.sendBeacon(session.progressUrl, body)
  else {
    // A finished episode leaves Up next on the server, so the queue is reloaded after it.
    let url = session.progressUrl
    if (ended && session.kind === 'podcast') {
      void inOrder(() => fetch(url, { method: 'POST', body, keepalive: true }).catch(() => {})).then(async () => {
        await refreshQueue()
        queueChanges++
        emit()
      })
    } else fetch(url, { method: 'POST', body, keepalive: true }).catch(() => {})
  }
}

// Remembers what's loaded, so a browser reload can bring the bar back (paused).
function remember(now = false) {
  if (!session || (!now && Date.now() - lastRemembered < 5000)) return
  lastRemembered = Date.now()
  try {
    sessionStorage.setItem(SAVED, JSON.stringify({ itemId: session.itemId, position: currentPosition() }))
  } catch {}
}


function readSaved(): { itemId: string; position: number } | null {
  try {
    return JSON.parse(sessionStorage.getItem(SAVED) ?? 'null')
  } catch {
    return null
  }
}

// After a full page load: bring back what this tab had loaded, paused where it was (a reload). In the
// phone app, what its own player has loaded comes back too, even after the app was opened again: it's
// still playing, or waiting in the notification.
export function restore() {
  if (restored || session || typeof window === 'undefined') return
  restored = true
  try {
    // Older versions kept it for good (localStorage), so it came back in every new tab.
    localStorage.removeItem(SAVED)
  } catch {}
  let saved = readSaved()
  let app = nativeAudio()
  if (app) {
    void app
      .state()
      .catch(() => null)
      .then((now) => {
        if (session) return
        if (now?.itemId) void playItem(now.itemId, { autoplay: false, at: now.position })
        else if (saved?.itemId) void playItem(saved.itemId, { autoplay: false, at: saved.position })
      })
    return
  }
  if (saved?.itemId)
    void playItem(saved.itemId, { autoplay: false, at: saved.position }).then(() => {
      // A reload brings back this tab's own spot; another device may have listened on since.
      lastSavedAt = 0
      void catchUp()
    })
}
