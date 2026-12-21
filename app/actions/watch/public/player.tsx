import Hls from 'hls.js'
import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { autoPlayOn } from '../../../ui/public/autoplay.tsx'
import { startGamepadKeys } from '../../../ui/public/gamepad-keys.ts'
import { preferredAudio } from '../../../ui/public/languages.ts'
import { pause as pauseAudio } from '../../../ui/public/player-store.ts'
import { report as reportNowPlaying, whenAskedToPause } from '../../../ui/public/now-playing.ts'

export interface SubtitleSource {
  src: string
  label: string
  language: string
}

// A prepared version of the video: the full one, a 720p one when its library
// keeps both, and an SDR copy of an HDR or 10-bit video. The viewer picks; the pick is remembered on this device for
// the next videos. The box's player takes the SDR copy by itself when its profile says (the Raspberry Pi 4).
export interface VideoVersion {
  id: 'full' | '1080p' | '720p' | 'sdr' | '720p-sdr'
  // e.g. "1080p", "4K", "720p".
  label: string
  src: string
}

const QUALITY_KEY = 'tms-quality'

function rememberedQuality(): string | null {
  try {
    return localStorage.getItem(QUALITY_KEY)
  } catch {
    return null
  }
}

function rememberQuality(id: string) {
  try {
    localStorage.setItem(QUALITY_KEY, id)
  } catch {}
}

export interface NextVideo {
  href: string
  title: string
  // e.g. "Next episode" or "Next in Favourites".
  label: string
}

interface Props {
  // The full version first.
  versions: VideoVersion[]
  subtitles: SubtitleSource[]
  // Where to start, in seconds (resume). 0 starts from the beginning.
  startPosition: number
  // Where to save progress; null when no user is picked.
  progressUrl: string | null
  // The film's length in seconds, when TMS knows it: the box's player bar uses it (with the file's index it no longer
  // reads the whole file first, so mpv's own length changed as it went).
  length?: number | null
  // What's playing: the title, and above it where it belongs (a show, a channel), if anywhere.
  title: string
  context: string | null
  // Where Back goes when there's no page to go back to (the item's page).
  backHref: string
  // What plays next: an episode or the next video of a playlist.
  next: NextVideo | null
  // Shown at the top, e.g. that progress isn't saved without a user.
  note: string | null
  // The user's audio language, as the codes tracks may have ("en", "eng"): it starts in that one.
  audioLanguages: string[]
}

// On the TMS box, its TV app plays videos natively (mpv, with the box's hardware decoding) on top of
// this page, which then only keeps the progress and goes on to the next video.
interface BoxPlayer {
  play(options: { url: string; sdr?: string | null; start: number; title: string; context: string | null; audio: string[]; pad: string | null; next: { label: string; title: string } | null; autoplay: boolean; subtitles: { url: string; label: string; language: string }[]; length?: number | null }): Promise<number>
  stop(): Promise<void>
}

interface BoxPlayerEvent {
  session: number
  type: 'progress' | 'ended' | 'closed' | 'error' | 'next'
  position: number
  duration: number | null
  ended?: boolean
  paused?: boolean
  message?: string
}

// The name of the controller pressed last, so the box's player can show its buttons.
function lastPad(): string | null {
  let pads = typeof navigator.getGamepads === 'function' ? [...navigator.getGamepads()].filter((pad): pad is Gamepad => pad !== null && pad.connected) : []
  pads.sort((a, b) => b.timestamp - a.timestamp)
  return pads[0]?.id ?? null
}

function boxPlayer(): BoxPlayer | null {
  return (window as { tmsApp?: { box?: { player?: BoxPlayer } } }).tmsApp?.box?.player ?? null
}

// Controls fade out after this long without a key, a mouse move or a tap (while playing).
const HIDE_AFTER_MS = 3500
// The "Next episode" card shows this many seconds before the end, and counts down this long.
const NEXT_CARD_SECONDS = 40
const COUNTDOWN_SECONDS = 10

function formatTime(seconds: number): string {
  let s = Math.max(0, Math.floor(seconds))
  let h = Math.floor(s / 3600)
  let m = Math.floor((s % 3600) / 60)
  let rest = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

type GlyphName = 'back' | 'play' | 'pause' | 'back10' | 'forward10' | 'tracks' | 'next' | 'fullscreen' | 'exitFullscreen' | 'volume' | 'volumeOff'

const GLYPHS: Record<GlyphName, string> = {
  back: 'M15 5l-7 7 7 7',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  back10: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4',
  forward10: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4',
  tracks: 'M3 5h18v13H3zM6.5 11h4M12.5 11h5M6.5 14.5h8M16.5 14.5h1',
  next: 'M6 5.5v13l9-6.5zM17 5v14',
  fullscreen: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  exitFullscreen: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
  volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a7.8 7.8 0 0 1 0 11',
  volumeOff: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5',
}

function Glyph(handle: Handle<{ name: GlyphName }>) {
  return () => {
    let { name } = handle.props
    let solid = name === 'play' || name === 'pause' || name === 'next'
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" class="pl-glyph">
        <path
          d={GLYPHS[name]}
          fill={solid ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width={solid ? '1' : '2'}
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        {(name === 'back10' || name === 'forward10') && (
          <text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="800" fill="currentColor" stroke="none">
            10
          </text>
        )}
      </svg>
    )
  }
}

// The video player: full screen from the start, Netflix-like controls over the picture that fade
// out while playing, and the same keys everywhere (TV remote, keyboard). hls.js plays the HLS
// stream in browsers without built-in HLS support (Chrome, Firefox).
export const Player = clientEntry(import.meta.url, function Player(handle: Handle<Props>) {
  let root: HTMLElement | null = null
  let video: HTMLVideoElement | null = null
  let hls: Hls | null = null
  let audioTracks: { name: string }[] = []
  let audioTrack = 0
  // The version playing: the one picked last on this device, when this video has it.
  let quality: VideoVersion['id'] = 'full'
  let version = () => handle.props.versions.find((v) => v.id === quality) ?? handle.props.versions[0]
  // Live H.264 (app/media/live.ts): for browsers that can't play the prepared HEVC copy, switched to on the first
  // codec error; its audio is the track that was picked (one track, so no audio menu).
  let live = false
  // Switching to it: a line under the spinner says why it takes a moment, until the video plays.
  let liveStarting = false
  let liveSrc = (src: string) => src.replace(/master\.m3u8$/, `live/master.m3u8${liveAudioKnown ? `?audio=${audioTrack}` : ''}`)
  // The prepared copy's soundtracks, read from its playlist (hls.js never lists them when it can't play the video):
  // the menu shows them in live mode, and picking one starts the live version again with it, from the same time.
  let liveAudioKnown = false
  async function liveAudioTracks(src: string): Promise<{ name: string; lang: string | null; isDefault: boolean }[]> {
    let text = await fetch(src).then((r) => (r.ok ? r.text() : ''), () => '')
    return text
      .split('\n')
      .filter((line) => line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO'))
      .map((line) => ({ name: /NAME="([^"]*)"/.exec(line)?.[1] ?? 'Audio', lang: /LANGUAGE="([^"]*)"/.exec(line)?.[1] ?? null, isDefault: line.includes('DEFAULT=YES') }))
  }
  let source = () => (live ? liveSrc(version().src) : version().src)
  let subtitle = -1
  let error: string | null = null
  let resumed = handle.props.startPosition > 0
  let lastSaved = -1

  let playing = false
  let waiting = true
  let time = 0
  let duration = 0
  let buffered = 0
  // While dragging the seek bar: where it would go.
  let dragTo: number | null = null
  let shown = true
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let menuOpen = false
  let fullscreen = false
  let tv = false
  // The volume, remembered on this device apart from audio's (player-store.ts). Only in a
  // browser: the phone app and the TV box have volume buttons.
  const VOLUME_KEY = 'tms-volume-video'
  let volume = 1
  let muted = false
  try {
    let saved = JSON.parse(globalThis.localStorage?.getItem(VOLUME_KEY) ?? 'null') as { volume?: number; muted?: boolean } | null
    if (saved && typeof saved.volume === 'number') volume = Math.min(1, Math.max(0, saved.volume))
    muted = Boolean(saved?.muted)
  } catch {}
  function keepVolume() {
    if (video) {
      video.volume = volume
      video.muted = muted
    }
    try {
      localStorage.setItem(VOLUME_KEY, JSON.stringify({ volume, muted }))
    } catch {}
    handle.update()
  }
  // The "Next episode" card: hidden by the user, and the countdown.
  let nextDismissed = false
  let countdown: number | null = null
  let countdownTimer: ReturnType<typeof setInterval> | null = null
  let leaving = false
  // Played by the box's native player instead of the video element.
  let native = false
  // The phone app's picture-in-picture (VideoPip.kt): the app is told when the video plays or pauses and its size, so
  // Home shrinks it to a small window; it says when that window opens or closes, and in it only the picture shows.
  let pip = false
  let appVideo = () =>
    (window as { tmsApp?: { video?: { state(s: { playing: boolean; width: number; height: number }): void } } }).tmsApp?.video ?? null
  function tellApp(node: HTMLVideoElement | null) {
    appVideo()?.state(node ? { playing: !node.paused && !node.ended, width: node.videoWidth, height: node.videoHeight } : { playing: false, width: 0, height: 0 })
  }

  // What this screen is watching, for the user's other screens (now-playing.ts): on play and pause, and every 15
  // seconds while playing. A movie page elsewhere then says it's being watched here.
  let lastReported = 0
  let reportedPlaying: boolean | null = null
  let boxPaused = false
  function reportWatching(position: number, ended: boolean) {
    let { progressUrl, title } = handle.props
    let itemId = progressUrl?.match(/\/watch\/([^/]+)\/progress/)?.[1]
    if (!itemId) return
    let nowPlaying = native ? !boxPaused : Boolean(video && !video.paused)
    if (ended) return reportNowPlaying(null)
    if (nowPlaying === reportedPlaying && Date.now() - lastReported < 15_000) return
    lastReported = Date.now()
    reportedPlaying = nowPlaying
    reportNowPlaying({ itemId, kind: 'video', title, href: location.pathname, position, playing: nowPlaying, speed: 1 })
  }
  // Another screen pressed "Play here" for something: this one pauses.
  whenAskedToPause(() => video?.pause())

  function sendProgress(position: number, length: number | null, force: boolean, ended: boolean) {
    let { progressUrl } = handle.props
    if (!progressUrl || !Number.isFinite(position)) return
    reportWatching(position, ended)
    if (!force && Math.abs(position - lastSaved) < 10) return
    lastSaved = position
    let body = new FormData()
    body.set('position', String(position))
    if (length !== null && Number.isFinite(length)) body.set('duration', String(length))
    if (ended) body.set('ended', 'yes')
    if (force && document.visibilityState === 'hidden') navigator.sendBeacon(progressUrl, body)
    else fetch(progressUrl, { method: 'POST', body, keepalive: true }).catch(() => {})
  }

  // Saves the position, at most every 10 seconds while playing; always on pause, end and leaving the page.
  function saveProgress(force: boolean, ended = false) {
    if (!video || native) return
    sendProgress(video.currentTime, Number.isFinite(video.duration) ? video.duration : null, force, ended)
  }

  // On the box: the native player plays it; this page saves the progress it reports, goes on to the
  // next video when it ends, and leaves when it's closed.
  // Not tied to the video element: the page switches to its own layout right after, which
  // replaces the element (and would end anything listening through it).
  function playNatively(box: BoxPlayer) {
    native = true
    waiting = false
    // The controller is the player's now (gamepad-keys.ts leaves it alone).
    document.documentElement.setAttribute('data-native-video', '')
    window.addEventListener('pagehide', () => void box.stop().catch(() => {}))
    let { startPosition, subtitles, title, context, audioLanguages } = handle.props
    let src = version().src
    let sdr = version().id === 'full' ? (handle.props.versions.find((v) => v.id === 'sdr') ?? handle.props.versions.find((v) => v.id === '720p-sdr')) : undefined
    let absolute = (url: string) => new URL(url, window.location.href).href
    let session: number | null = null
    window.addEventListener(
      'tms-box-player',
      (event) => {
        let detail = (event as CustomEvent<BoxPlayerEvent>).detail
        if (session === null || detail.session !== session) return
        if (detail.type === 'progress') {
          boxPaused = detail.paused === true
          // Always on pause, as in the browser's player.
          sendProgress(detail.position, detail.duration, detail.paused === true, false)
        } else if (detail.type === 'ended') {
          sendProgress(detail.position, detail.duration, true, true)
          if (handle.props.next && autoPlayOn()) {
            leaving = true
            window.location.replace(handle.props.next.href)
          }
        } else if (detail.type === 'next') {
          // The box's "Next episode" card: counted down, or A pressed.
          if (handle.props.next && !leaving) {
            leaving = true
            sendProgress(detail.position, detail.duration, true, false)
            window.location.replace(handle.props.next.href)
          }
        } else if (detail.type === 'closed') {
          document.documentElement.removeAttribute('data-native-video')
          if (!detail.ended) sendProgress(detail.position, detail.duration, true, false)
          if (!leaving) leave()
        } else if (detail.type === 'error') {
          error = `Playback failed: ${detail.message ?? 'unknown error'}`
          handle.update()
        }
      },
    )
    box
      .play({
        url: absolute(src),
        sdr: sdr ? absolute(sdr.src) : null,
        start: startPosition,
        title,
        context,
        audio: audioLanguages,
        pad: lastPad(),
        next: handle.props.next ? { label: handle.props.next.label, title: handle.props.next.title } : null,
        autoplay: autoPlayOn(),
        subtitles: subtitles.map((track) => ({ url: absolute(track.src), label: track.label, language: track.language })),
        length: handle.props.length ?? null,
      })
      .then((id) => {
        session = id
      })
      .catch((e: Error) => {
        error = `The box's player didn't start: ${e.message}`
        handle.update()
      })
    handle.update()
  }

  // --- Showing and hiding the controls ---

  function show() {
    let wasShown = shown
    shown = true
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = setTimeout(() => hide(), HIDE_AFTER_MS)
    if (!wasShown) handle.update()
  }

  function hide(force = false) {
    if (!force && (!playing || menuOpen || dragTo !== null)) return
    if (hideTimer) clearTimeout(hideTimer)
    menuOpen = false
    if (!shown) return
    shown = false
    // Keys go to the player (play/pause, seeking), not to a button that can't be seen.
    if (root?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    handle.update()
  }

  function focusPlay() {
    root?.querySelector<HTMLElement>('.pl-play')?.focus({ preventScroll: true })
  }

  // --- Playing ---

  function togglePlay() {
    if (!video) return
    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  }

  function seekTo(seconds: number) {
    if (!video) return
    let end = Number.isFinite(video.duration) ? video.duration : Infinity
    video.currentTime = Math.max(0, Math.min(end - 0.5, seconds))
    time = video.currentTime
    handle.update()
  }

  function skip(seconds: number) {
    if (video) seekTo(video.currentTime + seconds)
  }

  function leave() {
    if (leaving) return
    leaving = true
    saveProgress(true)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    if (history.length <= 1) {
      window.location.href = handle.props.backHref
      return
    }
    let here = window.location.href
    history.back()
    // If going back didn't leave the page (nothing to go back to), the item's page. Checked by the
    // address: going back without reloading keeps this timer, and it mustn't pull the user back.
    setTimeout(() => {
      if (leaving && document.visibilityState === 'visible' && window.location.href === here) window.location.href = handle.props.backHref
    }, 1500)
  }

  function goNext() {
    let { next } = handle.props
    if (!next || leaving) return
    leaving = true
    saveProgress(true)
    // In place of this video, so Back leaves the player instead of going to the previous episode.
    window.location.replace(next.href)
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void root?.requestFullscreen().catch(() => {})
  }

  // --- The "Next episode" card ---

  function nextCardShown(): boolean {
    return Boolean(handle.props.next) && !nextDismissed && duration > 0 && duration - time <= NEXT_CARD_SECONDS
  }

  function updateCountdown() {
    let want = nextCardShown() && playing && autoPlayOn()
    if (want && countdown === null) {
      countdown = COUNTDOWN_SECONDS
      countdownTimer = setInterval(() => {
        if (countdown === null) return
        countdown -= 1
        if (countdown <= 0) goNext()
        handle.update()
      }, 1000)
    } else if (!want && countdown !== null) {
      stopCountdown()
    }
  }

  function stopCountdown() {
    if (countdownTimer) clearInterval(countdownTimer)
    countdownTimer = null
    countdown = null
  }

  // --- Audio and subtitles ---

  function showSubtitle(index: number) {
    subtitle = index
    if (video) {
      Array.from(video.textTracks).forEach((track, i) => {
        track.mode = i === index ? 'showing' : 'disabled'
      })
    }
    handle.update()
  }

  function pickAudio(index: number) {
    audioTrack = index
    if (live && hls && video) {
      // The live version has one soundtrack: start it again with this one, where it was.
      let at = video.currentTime
      let wasPlaying = !video.paused
      liveAudioKnown = true
      hls.config.startPosition = at
      hls.loadSource(source())
      if (wasPlaying) video.addEventListener('canplay', () => void video!.play().catch(() => {}), { once: true })
    } else if (hls) hls.audioTrack = index
    handle.update()
  }

  // Another version, from where it is, with the same audio track (subtitles are shared).
  let keepAudio = -1
  function pickQuality(id: VideoVersion['id']) {
    rememberQuality(id)
    if (id === quality || !video) return
    quality = id
    let at = video.currentTime
    let wasPlaying = !video.paused
    if (hls) {
      keepAudio = audioTrack
      hls.config.startPosition = at
      hls.loadSource(source())
    } else {
      video.src = source()
      video.addEventListener('loadedmetadata', () => (video!.currentTime = at), { once: true })
    }
    if (wasPlaying) video.addEventListener('canplay', () => void video!.play().catch(() => {}), { once: true })
    handle.update()
  }

  function openMenu() {
    menuOpen = true
    show()
    handle.update()
    setTimeout(() => root?.querySelector<HTMLElement>('.pl-menu [aria-checked="true"]')?.focus({ preventScroll: true }), 0)
  }

  function closeMenu() {
    menuOpen = false
    handle.update()
    show()
    setTimeout(() => root?.querySelector<HTMLElement>('.pl-tracks')?.focus({ preventScroll: true }), 0)
  }

  // --- Keys: the same for a TV remote and a keyboard ---

  // Moves the focus between the controls: Left/Right along a row, Up/Down between rows.
  function moveFocus(direction: 'left' | 'right' | 'up' | 'down'): boolean {
    if (!root) return false
    let all = [...root.querySelectorAll<HTMLElement>('[data-row]')].filter((el) => el.getClientRects().length > 0)
    let current = document.activeElement as HTMLElement | null
    if (!current || !all.includes(current)) {
      focusPlay()
      return true
    }
    let row = Number(current.dataset.row)
    let box = current.getBoundingClientRect()
    let centre = box.left + box.width / 2
    if (direction === 'left' || direction === 'right') {
      let same = all.filter((el) => Number(el.dataset.row) === row).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
      let at = same.indexOf(current)
      let to = same[direction === 'left' ? at - 1 : at + 1]
      to?.focus({ preventScroll: true })
      return true
    }
    let rows = [...new Set(all.map((el) => Number(el.dataset.row)))].sort((a, b) => a - b)
    let target = rows[rows.indexOf(row) + (direction === 'up' ? -1 : 1)]
    if (target === undefined) return true
    let candidates = all.filter((el) => Number(el.dataset.row) === target)
    let nearest = candidates.sort((a, b) => {
      let ra = a.getBoundingClientRect()
      let rb = b.getBoundingClientRect()
      return Math.abs(ra.left + ra.width / 2 - centre) - Math.abs(rb.left + rb.width / 2 - centre)
    })[0]
    nearest?.focus({ preventScroll: true })
    return true
  }

  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    let key = event.key
    let isBack = key === 'Escape' || key === 'BrowserBack' || key === 'GoBack' || key === 'Backspace'
    let handled = true
    let focused = document.activeElement as HTMLElement | null
    let onSeekBar = focused?.classList.contains('pl-seek') ?? false

    if (key.startsWith('Media')) {
      if (key === 'MediaPlayPause') togglePlay()
      else if (key === 'MediaPlay') void video?.play().catch(() => {})
      else if (key === 'MediaPause' || key === 'MediaStop') video?.pause()
      else if (key === 'MediaFastForward' || key === 'MediaTrackNext') skip(30)
      else if (key === 'MediaRewind' || key === 'MediaTrackPrevious') skip(-30)
      else handled = false
      if (handled) show()
    } else if (menuOpen) {
      // The audio and subtitle menu: Up/Down/Left/Right move, Enter picks, Back closes it.
      if (isBack) closeMenu()
      else if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
        let options = [...(root?.querySelectorAll<HTMLElement>('.pl-menu button') ?? [])]
        let at = options.indexOf(focused as HTMLElement)
        let columns = [...(root?.querySelectorAll<HTMLElement>('.pl-menu-column') ?? [])]
        if (key === 'ArrowUp' || key === 'ArrowDown') {
          let column = focused?.closest('.pl-menu-column')
          let inColumn = [...(column?.querySelectorAll<HTMLElement>('button') ?? [])]
          let i = inColumn.indexOf(focused as HTMLElement)
          inColumn[key === 'ArrowUp' ? i - 1 : i + 1]?.focus({ preventScroll: true })
        } else {
          let column = focused?.closest('.pl-menu-column')
          let other = columns[columns.indexOf(column as HTMLElement) + (key === 'ArrowLeft' ? -1 : 1)]
          ;(other?.querySelector<HTMLElement>('[aria-checked="true"]') ?? other?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true })
        }
        if (at === -1) options[0]?.focus({ preventScroll: true })
      } else handled = key === 'Enter' || key === ' ' ? false : true
    } else if (!shown) {
      // Controls hidden: Left/Right seek, Enter/Space play or pause, Back leaves; anything else shows them.
      if (key === 'ArrowLeft') {
        skip(-10)
        show()
        focusSeekBar()
      } else if (key === 'ArrowRight') {
        skip(10)
        show()
        focusSeekBar()
      } else if (key === 'Enter' || key === ' ') {
        togglePlay()
        show()
        focusPlay()
      } else if (isBack) {
        leave()
      } else {
        show()
        focusPlay()
      }
    } else {
      show()
      if (isBack) {
        if (playing) hide(true)
        else leave()
      } else if (key === ' ' && !(focused?.tagName === 'BUTTON' && !focused.classList.contains('pl-play'))) {
        togglePlay()
      } else if (onSeekBar && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        skip(key === 'ArrowLeft' ? -10 : 10)
      } else if (key === 'Enter' && (onSeekBar || !focused || !root?.contains(focused))) {
        togglePlay()
      } else if (key === 'ArrowLeft') moveFocus('left')
      else if (key === 'ArrowRight') moveFocus('right')
      else if (key === 'ArrowUp') moveFocus('up')
      else if (key === 'ArrowDown') moveFocus('down')
      else if (key === 'f' && !tv) toggleFullscreen()
      else handled = false
    }
    if (handled) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  function focusSeekBar() {
    setTimeout(() => root?.querySelector<HTMLElement>('.pl-seek')?.focus({ preventScroll: true }), 0)
  }

  // --- The seek bar with a pointer ---

  function seekFraction(event: PointerEvent, bar: HTMLElement): number {
    let box = bar.getBoundingClientRect()
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))
  }

  // --- Setting up ---

  function attachRoot(node: HTMLElement, signal: AbortSignal) {
    root = node
    tv = document.documentElement.hasAttribute('data-tv')
    // Before the TV view's own keys (they listen on the document).
    window.addEventListener('keydown', onKey, { capture: true, signal })
    startGamepadKeys(signal)
    document.addEventListener('fullscreenchange', () => {
      fullscreen = Boolean(document.fullscreenElement)
      handle.update()
    }, { signal })
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveProgress(true), { signal })
    // Coming back to this page from the browser's cache (Back, then Forward): it's not leaving any more.
    window.addEventListener('pageshow', () => {
      leaving = false
    }, { signal })
    window.addEventListener('pagehide', () => saveProgress(true), { signal })
    node.addEventListener('pointermove', (event) => event.pointerType === 'mouse' && show(), { signal })
    signal.addEventListener('abort', () => {
      if (hideTimer) clearTimeout(hideTimer)
      stopCountdown()
    })
    show()
  }

  function attachVideo(node: HTMLVideoElement, signal: AbortSignal) {
    video = node
    node.volume = volume
    node.muted = muted
    // A video takes over from any audio that's playing.
    if (native) return
    pauseAudio()
    if (handle.props.versions.some((v) => v.id === rememberedQuality())) quality = rememberedQuality() as VideoVersion['id']
    let box = boxPlayer()
    if (box) {
      playNatively(box)
      return
    }
    if (appVideo()) {
      for (let type of ['play', 'pause', 'ended', 'resize', 'loadedmetadata']) node.addEventListener(type, () => tellApp(node), { signal })
      window.addEventListener('pagehide', () => tellApp(null), { signal })
      window.addEventListener('tms-pip', (event) => {
        pip = Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active)
        if (pip && menuOpen) closeMenu()
        show()
        handle.update()
      }, { signal })
      signal.addEventListener('abort', () => tellApp(null))
    }
    let { startPosition } = handle.props
    let src = version().src
    let refresh = () => {
      time = node.currentTime
      duration = Number.isFinite(node.duration) ? node.duration : 0
      let ranges = node.buffered
      buffered = 0
      for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= time + 1) buffered = Math.max(buffered, ranges.end(i))
      updateCountdown()
      handle.update()
    }
    node.addEventListener('timeupdate', () => {
      saveProgress(false)
      if (resumed && time > startPosition + 60) resumed = false
      refresh()
    }, { signal })
    node.addEventListener('durationchange', refresh, { signal })
    node.addEventListener('progress', refresh, { signal })
    node.addEventListener('play', () => {
      playing = true
      reportWatching(node.currentTime, false)
      show()
      refresh()
    }, { signal })
    node.addEventListener('pause', () => {
      playing = false
      saveProgress(true)
      show()
      refresh()
    }, { signal })
    node.addEventListener('waiting', () => {
      waiting = true
      handle.update()
    }, { signal })
    node.addEventListener('playing', () => {
      waiting = false
      liveStarting = false
      handle.update()
    }, { signal })
    node.addEventListener('canplay', () => {
      waiting = false
      handle.update()
    }, { signal })
    node.addEventListener(
      'ended',
      () => {
        saveProgress(true, true)
        if (handle.props.next && autoPlayOn()) goNext()
      },
      { signal },
    )
    // Pressing Play brought you here, so it plays right away. If the browser blocks that, the big Play button waits.
    node.addEventListener('loadedmetadata', () => void node.play().catch(() => {
      waiting = false
      handle.update()
    }), { once: true, signal })
    if (Hls.isSupported()) {
      hls = new Hls({ startPosition: startPosition > 0 ? startPosition : -1 })
      // The audio track list is filled in after the manifest is parsed, so wait for this event.
      let pickedAudio = false
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
        // The live version has one soundtrack built in; its menu lists the prepared copy's (liveAudioTracks).
        if (live) return
        audioTracks = data.audioTracks.map((track) => ({ name: track.name }))
        // Once: the user's language, when the video has it.
        let preferred = pickedAudio ? keepAudio : preferredAudio(data.audioTracks, handle.props.audioLanguages)
        pickedAudio = true
        keepAudio = -1
        if (preferred >= 0 && preferred !== hls!.audioTrack) hls!.audioTrack = preferred
        audioTrack = hls!.audioTrack
        handle.update()
      })
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_event, data) => {
        if (live) return
        audioTrack = data.id
        handle.update()
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        // A format this browser can't play (HEVC in plain Chromium, the Steam Frame): the live H.264 version, from here.
        let codecs = [Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR, Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR, Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR]
        if (!live && codecs.includes(data.details as never)) {
          live = true
          liveStarting = true
          waiting = true
          let at = node.currentTime > 0 ? node.currentTime : startPosition
          void liveAudioTracks(version().src).then((tracks) => {
            audioTracks = tracks.map((track) => ({ name: track.name }))
            // The user's language when the video has it, as in the normal player; else the video's default.
            let preferred = preferredAudio(tracks, handle.props.audioLanguages)
            if (preferred >= 0) {
              audioTrack = preferred
              liveAudioKnown = true
            } else audioTrack = Math.max(0, tracks.findIndex((track) => track.isDefault))
            hls!.config.startPosition = at > 0 ? at : -1
            hls!.loadSource(source())
            handle.update()
          })
          return
        }
        error = live ? `Playback failed (${data.details}).` : `Playback failed (${data.details}). This browser may not support HEVC video.`
        waiting = false
        handle.update()
      })
      hls.loadSource(src)
      hls.attachMedia(node)
      signal.addEventListener('abort', () => hls?.destroy())
    } else if (node.canPlayType('application/vnd.apple.mpegurl')) {
      node.src = src
      if (startPosition > 0) node.addEventListener('loadedmetadata', () => (node.currentTime = startPosition), { once: true, signal })
    } else {
      error = "This browser can't play HLS streams."
      waiting = false
      handle.update()
    }
  }

  // A click on the picture: with a mouse it plays or pauses; a tap shows or hides the controls.
  function onSurface(event: PointerEvent) {
    if (event.pointerType === 'mouse') {
      if (menuOpen) closeMenu()
      else togglePlay()
      show()
      return
    }
    // On a phone or tablet, the first tap also makes it really full screen, turned sideways.
    if (!tv && !document.fullscreenElement && root?.requestFullscreen) {
      void root
        .requestFullscreen()
        .then(() => (screen.orientation as { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
        .catch(() => {})
    }
    if (menuOpen) closeMenu()
    else if (shown && playing) hide(true)
    else show()
  }

  return () => {
    let { subtitles, title, context, next, note } = handle.props
    if (native) {
      return (
        <div class="video-player pl-native" mix={ref(attachRoot)}>
          <video playsInline hidden mix={ref(attachVideo)} />
          <div class="pl-native-card">
            {context && <span class="pl-context">{context}</span>}
            <strong>{title}</strong>
            {error ? <p class="pl-error">{error}</p> : <span class="muted">Playing on the TV. Back on the remote returns here.</span>}
            <button type="button" class="pl-button" mix={on('click', leave)}>
              Back
            </button>
          </div>
        </div>
      )
    }
    let at = dragTo ?? time
    let fraction = duration > 0 ? at / duration : 0
    let versions = handle.props.versions
    let hasMenu = audioTracks.length > 1 || subtitles.length > 0 || versions.length > 1 || live
    let card = nextCardShown() ? next : null
    return (
      <div class={['video-player', shown ? 'pl-shown' : 'pl-idle', menuOpen ? 'pl-menu-open' : '', pip ? 'pl-pip' : ''].join(' ')} mix={ref(attachRoot)}>
        <video playsInline mix={ref(attachVideo)}>
          {subtitles.map((track) => (
            <track kind="subtitles" src={track.src} label={track.label} srcLang={track.language || undefined} />
          ))}
        </video>
        <div
          class="pl-surface"
          mix={[
            on('pointerup', (event) => onSurface(event as PointerEvent)),
            on('dblclick', () => {
              if (!tv) toggleFullscreen()
            }),
          ]}
        />
        {waiting && !error && <span class="pl-spinner" aria-label="Loading" />}
        {waiting && !error && live && (
          <p class="pl-live-note" role="status">
            {liveStarting
              ? "This browser can't play this video's format (HEVC). Converting it to one it can play (H.264)… this takes a few seconds."
              : 'Converting…'}
          </p>
        )}
        {error && <p class="pl-error">{error}</p>}

        <div class="pl-top">
          <button type="button" class="pl-button" data-row="0" aria-label="Back" mix={on('click', leave)}>
            <Glyph name="back" />
          </button>
          <div class="pl-title">
            {context && <span class="pl-context">{context}</span>}
            <span class="pl-name">{title}</span>
            {note && <span class="pl-note">{note}</span>}
          </div>
        </div>

        <div class="pl-middle">
          <button type="button" class="pl-button pl-big" data-row="1" aria-label="Back 10 seconds" mix={on('click', () => skip(-10))}>
            <Glyph name="back10" />
          </button>
          <button type="button" class="pl-button pl-big pl-play" data-row="1" aria-label={playing ? 'Pause' : 'Play'} mix={on('click', togglePlay)}>
            <Glyph name={playing ? 'pause' : 'play'} />
          </button>
          <button type="button" class="pl-button pl-big" data-row="1" aria-label="Forward 10 seconds" mix={on('click', () => skip(10))}>
            <Glyph name="forward10" />
          </button>
        </div>

        <div class="pl-bottom">
          {resumed && (
            <p class="pl-resumed">
              Resumed at {formatTime(handle.props.startPosition)}
              <button
                type="button"
                class="pl-chip"
                data-row="2"
                mix={on('click', () => {
                  seekTo(0)
                  resumed = false
                  handle.update()
                })}
              >
                Start from the beginning
              </button>
            </p>
          )}
          <div class="pl-timeline">
            <span class="pl-time">{formatTime(at)}</span>
            <div
              class="pl-seek"
              role="slider"
              tabIndex={0}
              data-row="3"
              aria-label="Position"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(at)}
              aria-valuetext={`${formatTime(at)} of ${formatTime(duration)}`}
              mix={[
                on('pointerdown', (event) => {
                  let bar = event.currentTarget as HTMLElement
                  bar.setPointerCapture((event as PointerEvent).pointerId)
                  dragTo = seekFraction(event as PointerEvent, bar) * duration
                  show()
                  handle.update()
                }),
                on('pointermove', (event) => {
                  if (dragTo === null) return
                  dragTo = seekFraction(event as PointerEvent, event.currentTarget as HTMLElement) * duration
                  handle.update()
                }),
                on('pointerup', (event) => {
                  if (dragTo === null) return
                  let to = seekFraction(event as PointerEvent, event.currentTarget as HTMLElement) * duration
                  dragTo = null
                  seekTo(to)
                  show()
                }),
              ]}
            >
              <span class="pl-seek-buffered" style={`width: ${duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0}%`} />
              <span class="pl-seek-done" style={`width: ${fraction * 100}%`} />
              <span class="pl-seek-knob" style={`left: ${fraction * 100}%`} />
            </div>
            <span class="pl-time">−{formatTime(duration - at)}</span>
          </div>
          <div class="pl-buttons">
            {!tv && typeof window !== 'undefined' && !(window as { tmsApp?: unknown }).tmsApp && (
              <span class="volume pl-volume">
                <button
                  type="button"
                  class="pl-button"
                  data-row="4"
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  mix={on('click', () => {
                    muted = !muted
                    if (!muted && volume === 0) volume = 0.5
                    keepVolume()
                    show()
                  })}
                >
                  <Glyph name={muted || volume === 0 ? 'volumeOff' : 'volume'} />
                </button>
                <input
                  type="range"
                  class="volume-slider"
                  min="0"
                  max="100"
                  step="1"
                  value={String(Math.round((muted ? 0 : volume) * 100))}
                  aria-label="Volume"
                  data-row="4"
                  style={`--level: ${Math.round((muted ? 0 : volume) * 100)}%`}
                  mix={on('input', (event) => {
                    volume = Number((event.currentTarget as HTMLInputElement).value) / 100
                    if (volume > 0) muted = false
                    keepVolume()
                    show()
                  })}
                />
              </span>
            )}
            <span class="pl-gap" />
            {hasMenu && (
              <button type="button" class="pl-button pl-tracks" data-row="4" aria-label="Audio and subtitles" aria-expanded={menuOpen ? 'true' : 'false'} mix={on('click', () => (menuOpen ? closeMenu() : openMenu()))}>
                <Glyph name="tracks" />
              </button>
            )}
            {next && (
              <button type="button" class="pl-button" data-row="4" aria-label={`${next.label}: ${next.title}`} mix={on('click', goNext)}>
                <Glyph name="next" />
              </button>
            )}
            {!tv && (
              <button type="button" class="pl-button" data-row="4" aria-label={fullscreen ? 'Leave full screen' : 'Full screen'} mix={on('click', toggleFullscreen)}>
                <Glyph name={fullscreen ? 'exitFullscreen' : 'fullscreen'} />
              </button>
            )}
          </div>
        </div>

        {menuOpen && (
          <div class="pl-menu" role="dialog" aria-label="Quality, audio and subtitles">
            {live && <p class="pl-menu-note">Converted live for this browser: it can't play HEVC, so TMS turns the video into H.264 while you watch. Seeking takes a second longer.</p>}
            {versions.length > 1 && (
              <div class="pl-menu-column" role="radiogroup" aria-label="Quality">
                <h2>Quality</h2>
                {versions.map((v) => (
                  <button type="button" role="radio" aria-checked={v.id === version().id ? 'true' : 'false'} mix={on('click', () => pickQuality(v.id))}>
                    {v.label}
                  </button>
                ))}
              </div>
            )}
            {audioTracks.length > 1 && (
              <div class="pl-menu-column" role="radiogroup" aria-label="Audio">
                <h2>Audio</h2>
                {audioTracks.map((track, i) => (
                  <button type="button" role="radio" aria-checked={i === audioTrack ? 'true' : 'false'} mix={on('click', () => pickAudio(i))}>
                    {track.name || `Track ${i + 1}`}
                  </button>
                ))}
              </div>
            )}
            {subtitles.length > 0 && (
              <div class="pl-menu-column" role="radiogroup" aria-label="Subtitles">
                <h2>Subtitles</h2>
                <button type="button" role="radio" aria-checked={subtitle === -1 ? 'true' : 'false'} mix={on('click', () => showSubtitle(-1))}>
                  Off
                </button>
                {subtitles.map((track, i) => (
                  <button type="button" role="radio" aria-checked={i === subtitle ? 'true' : 'false'} mix={on('click', () => showSubtitle(i))}>
                    {track.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {card && (
          <div class="pl-next" role="status">
            <span class="pl-next-label">{card.label}</span>
            <strong class="pl-next-title">{card.title}</strong>
            <span class="pl-next-buttons">
              <button type="button" class="primary" data-row="5" mix={on('click', goNext)}>
                {countdown !== null ? `Play in ${countdown}` : 'Play now'}
              </button>
              <button
                type="button"
                class="quiet"
                data-row="5"
                mix={on('click', () => {
                  nextDismissed = true
                  stopCountdown()
                  handle.update()
                })}
              >
                Hide
              </button>
            </span>
          </div>
        )}
      </div>
    )
  }
})
