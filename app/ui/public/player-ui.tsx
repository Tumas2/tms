import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { close, dismissCatchUp, getState, musicMode, musicStep, playHere, playItem, refreshQueue, restore, seek, setSleep, setSpeed, setVolume, skip, start, subscribe, toggle, toggleMute, undoCatchUp } from './player-store.ts'
import { livePosition, others, pauseOther, subscribeNow } from './now-playing.ts'
import type { Remote } from './now-playing.ts'
import type { AudioSession, CaughtUp, PlayerState } from './player-store.ts'
import { Icon, PlayIcon, tileColour } from './icons.tsx'
import { openQueues } from './queues.tsx'

const SPEEDS = [0.8, 1, 1.1, 1.25, 1.5, 1.75, 2]

function formatTime(seconds: number): string {
  let s = Math.max(0, Math.floor(seconds))
  let h = Math.floor(s / 3600)
  let m = Math.floor((s % 3600) / 60)
  let rest = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

// Full controls on the play page. Starts the item in the shared player (or picks it up if it's
// already playing), so leaving the page doesn't stop it.
function ago(at: number): string {
  let minutes = Math.round((Date.now() - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  let hours = Math.round(minutes / 60)
  return hours < 24 ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : 'earlier'
}

// Another device listened on, so the position moved (player-store.ts, catchUp). Stays until closed or played.
function CatchUpNote(handle: Handle<{ caughtUp: CaughtUp }>) {
  return () => {
    let { from, to, at } = handle.props.caughtUp
    return (
      <div class="catch-up" role="status">
        <div>
          <strong>Listened on another device</strong>
          <span>
            Moved from {formatTime(from)} to {formatTime(to)}, saved there {ago(at)}.
          </span>
        </div>
        <button type="button" class="quiet" mix={[on('click', undoCatchUp)]}>
          Go back
        </button>
        <button type="button" class="quiet" aria-label="Close" mix={[on('click', dismissCatchUp)]}>
          <Icon name="close" size={16} />
        </button>
      </div>
    )
  }
}

// Volume: a speaker that mutes, and a slider. Only in a browser: the phone app and the TV box have volume buttons.
function showVolume(): boolean {
  return typeof window !== 'undefined' && !(window as { tmsApp?: unknown }).tmsApp
}

function VolumeControl(handle: Handle<{ volume: number; muted: boolean }>) {
  return () => {
    if (!showVolume()) return <span hidden />
    let { volume, muted } = handle.props
    let shown = muted ? 0 : volume
    return (
      <span class="volume">
        <button type="button" class="volume-button" aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} mix={on('click', toggleMute)}>
          <Icon name={shown === 0 ? 'volume-off' : 'volume'} size={20} />
        </button>
        <input
          type="range"
          class="volume-slider"
          min="0"
          max="100"
          step="1"
          value={String(Math.round(shown * 100))}
          aria-label="Volume"
          style={`--level: ${Math.round(shown * 100)}%`}
          mix={on('input', (event) => setVolume(Number((event.currentTarget as HTMLInputElement).value) / 100))}
        />
      </span>
    )
  }
}

// "Playing on Anna's phone" (or paused there), under the title of the item loaded here.
function ElsewhereLine(handle: Handle<{ remote: Remote }>) {
  return () => {
    let { remote } = handle.props
    return (
      <span class={remote.playing ? 'elsewhere live' : 'elsewhere'}>
        {remote.playing ? 'Playing' : 'Paused'} on {remote.deviceName} · {formatTime(livePosition(remote))}
      </span>
    )
  }
}

// Nothing loaded in this tab, something playing on another device: a slim bar saying so, with Play here (audio;
// a video only links to its page).
function ElsewhereBar(handle: Handle<{ remote: Remote }>) {
  return () => {
    let { remote } = handle.props
    let takeOver = () => {
      pauseOther(remote.deviceId)
      void playItem(remote.itemId, { autoplay: true, at: livePosition(remote) })
    }
    return (
      <section class="player elsewhere-bar" aria-label="Playing on another device">
        <div class="player-main">
          <div class="player-text">
            <a href={remote.href}>{remote.title}</a>
            <span class="elsewhere live">
              {remote.kind === 'video' ? 'Watching' : 'Playing'} on {remote.deviceName} · {formatTime(livePosition(remote))}
            </span>
          </div>
          <div class="player-controls">
            {remote.kind === 'video' ? (
              <a class="button" href={remote.href}>
                Open
              </a>
            ) : (
              <button type="button" class="play-here" mix={on('click', takeOver)}>
                <PlayIcon playing={false} /> Play here
              </button>
            )}
          </div>
        </div>
      </section>
    )
  }
}

export const NowPlaying = clientEntry(
  import.meta.url,
  function NowPlaying(handle: Handle<{ session: AudioSession; autoplay: boolean }>) {
    let state: PlayerState = getState()
    // While the slider is held, it shows where it's being dragged instead of the playing position.
    let dragging: number | null = null
    subscribe(handle.signal, (next) => {
      state = next
      handle.update()
    })
    // The first render in the browser must match the server's markup, which knows nothing of the
    // player: else taking it over goes wrong (with an error already showing, the controls appeared
    // twice). So the player's own state (an error, a sleep timer, "mine") shows from the next render.
    let mounted = false
    if (typeof window !== 'undefined') {
      setTimeout(() => {
        mounted = true
        handle.update()
      }, 0)
    }
    // Start the item from the props; again when the page moves on to another item (the component
    // can stay mounted when going from one play page to the next).
    let startedFor: string | null = null
    let ensureStarted = () => {
      let { session, autoplay } = handle.props
      let key = `${session.itemId}|${session.restart}|${session.startPosition}`
      if (typeof window === 'undefined' || key === startedFor) return
      startedFor = key
      // Just opening the page (no autoplay) doesn't take over from something else that's playing: Play does.
      let now = getState()
      if (!autoplay && now.playing && now.session && now.session.itemId !== session.itemId) return
      start(session, { autoplay })
    }
    ensureStarted()

    return () => {
      queueMicrotask(ensureStarted)
      let { session } = handle.props
      // Until this item is the one loaded (also while the page is rendered on the server), the same
      // controls are shown from the session's own details, so the markup doesn't change on load.
      let mine = mounted && state.session?.itemId === session.itemId
      let chapters = session.chapters
      let total = mine ? state.total : session.parts.reduce((sum, part) => sum + part.duration, 0)
      let position = mine ? state.position : session.startPosition
      let playing = mine && state.playing
      let speed = state.speed
      let chapter = mine ? state.chapter : Math.max(0, chapters.findLastIndex((c) => c.start <= position))
      // Playing on another device: Play takes over (the other one pauses).
      let play = mine ? (state.elsewhere?.playing && !playing ? playHere : toggle) : () => start({ ...session, restart: true }, { autoplay: true })
      let shown = dragging ?? position
      let percent = (value: number) => (total > 0 ? Math.min(100, (value / total) * 100) : 0)
      return (
        <div class="np">
          {mine && state.error && <p class="error notice">{state.error}</p>}
          {mine && state.caughtUp && <CatchUpNote caughtUp={state.caughtUp} />}
          {mine && state.elsewhere && !playing && (
            <div class="playing-elsewhere" role="status">
              <ElsewhereLine remote={state.elsewhere} />
              {state.elsewhere.playing && (
                <button type="button" class="play-here" mix={on('click', playHere)}>
                  <PlayIcon playing={false} /> Play here
                </button>
              )}
            </div>
          )}
          {chapters.length > 0 && (
            <p class="muted np-chapter">
              Chapter {chapter + 1} of {chapters.length} · {chapters[chapter]?.title}
            </p>
          )}
          <div class="np-seek" style={`--done: ${percent(shown).toFixed(2)}%`}>
            {/* Chapter marks; left out when there are so many they'd just be noise. */}
            {chapters.length <= 30 &&
              chapters.slice(1).map((c) => (
                <span class="np-mark" style={`left: ${percent(c.start).toFixed(2)}%`} />
              ))}
            <input
              type="range"
              min="0"
              max={String(Math.floor(total))}
              step="1"
              value={String(Math.floor(shown))}
              aria-label="Position"
              disabled={!mine}
              mix={[
                on('input', (event) => {
                  dragging = Number((event.currentTarget as HTMLInputElement).value)
                  handle.update()
                }),
                on('change', (event) => {
                  dragging = null
                  seek(Number((event.currentTarget as HTMLInputElement).value))
                }),
              ]}
            />
          </div>
          <div class="np-times">
            <span>{formatTime(shown)}</span>
            <span>−{formatTime(total - shown)}</span>
          </div>
          <div class="np-controls">
            {chapters.length > 0 && (
              <button
                type="button"
                class="np-chapter-button"
                aria-label="Previous chapter"
                disabled={!mine || chapter <= 0}
                mix={on('click', () => seek(chapters[chapter - 1]?.start ?? 0))}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M6 5v14M19 5l-10 7 10 7z" />
                </svg>
              </button>
            )}
            <button type="button" class="np-skip" aria-label="Back 30 seconds" disabled={!mine} mix={on('click', () => skip(-30))}>
              −30
            </button>
            <button type="button" class="primary np-play" aria-label={playing ? 'Pause' : 'Play'} mix={on('click', play)}>
              <PlayIcon playing={playing} size={28} />
            </button>
            <button type="button" class="np-skip" aria-label="Forward 30 seconds" disabled={!mine} mix={on('click', () => skip(30))}>
              +30
            </button>
            {chapters.length > 0 && (
              <button
                type="button"
                class="np-chapter-button"
                aria-label="Next chapter"
                disabled={!mine || chapter >= chapters.length - 1}
                mix={on('click', () => seek(chapters[chapter + 1]?.start ?? total))}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M18 5v14M5 5l10 7-10 7z" />
                </svg>
              </button>
            )}
          </div>
          {mine && (
            <div class="np-volume">
              <VolumeControl volume={state.volume} muted={state.muted} />
            </div>
          )}
          <div class="np-options">
            <label class="np-option">
              Sleep timer
              <select
                mix={on('change', (event) => {
                  let value = (event.currentTarget as HTMLSelectElement).value
                  setSleep(value === 'off' || value === 'chapter' || value === 'end' ? value : Number(value))
                })}
              >
                <option value="off" selected={!mounted || state.sleep.kind === 'off'}>
                  Off
                </option>
                {mounted && state.sleep.kind === 'minutes' && (
                  <option value="keep" selected disabled>
                    {formatTime(state.sleep.left)} left
                  </option>
                )}
                {[15, 30, 45, 60].map((minutes) => (
                  <option value={String(minutes)}>{minutes} min</option>
                ))}
                {chapters.length > 0 && (
                  <option value="chapter" selected={mounted && state.sleep.kind === 'chapter'}>
                    End of chapter
                  </option>
                )}
                <option value="end" selected={mounted && state.sleep.kind === 'end'}>
                  {session.kind === 'podcast' ? 'End of episode' : 'End of book'}
                </option>
              </select>
            </label>
            <label class="np-option">
              Speed
              <select mix={on('change', (event) => setSpeed(Number((event.currentTarget as HTMLSelectElement).value)))}>
                {SPEEDS.map((value) => (
                  <option value={String(value)} selected={value === speed}>
                    {value}×
                  </option>
                ))}
              </select>
            </label>
          </div>
          {session.nextItemId && <p class="muted">The next episode in Up next plays afterwards.</p>}
        </div>
      )
    }
  },
)

// The chapter list beside the full player: listened chapters dimmed, the current one marked.
// Clicking a chapter jumps there.
export const ChapterList = clientEntry(import.meta.url, function ChapterList(handle: Handle<{ session: AudioSession }>) {
  let state: PlayerState = getState()
  subscribe(handle.signal, (next) => {
    state = next
    handle.update()
  })
  return () => {
    let { session } = handle.props
    let mine = state.session?.itemId === session.itemId
    let current = mine ? state.chapter : -1
    return (
      <ol class="rows chapter-list">
        {session.chapters.map((c, i) => {
          let end = session.chapters[i + 1]?.start ?? (mine ? state.total : c.start)
          return (
            <li key={String(i)} class={i === current ? 'row current' : i < current ? 'row dim' : 'row'}>
              <button
                type="button"
                class="chapter-button"
                mix={on('click', () => (mine ? seek(c.start, true) : start({ ...session, startPosition: c.start, restart: true }, { autoplay: true })))}
              >
                <span class="row-main">
                  <strong>
                    {i + 1} · {c.title}
                  </strong>
                </span>
                <span class="muted">{end > c.start ? formatTime(end - c.start) : formatTime(c.start)}</span>
              </button>
            </li>
          )
        })}
      </ol>
    )
  }
})

// The bar at the bottom of every page while something is loaded. Hidden on that item's own play
// page, which has the full controls (songs have none, so it stays for them). Podcasts and songs have a
// queue button that opens the Queues panel (queues.tsx).
export const MiniPlayer = clientEntry(import.meta.url, function MiniPlayer(handle: Handle<{ path: string; page: string }>) {
  let state: PlayerState = getState()
  let seenPage: string | null = null
  let seenChanges = state.queueChanges
  subscribe(handle.signal, (next) => {
    state = next
    // The player changed Up next (started or finished an episode): refresh the page, so lists that
    // show the queue ("Your queue", "In your queue") are right without reloading.
    if (next.queueChanges !== seenChanges) {
      seenChanges = next.queueChanges
      void handle.frame.reload()
    }
    handle.update()
  })
  restore()
  // What plays on this user's other devices (now-playing.ts); the bar ticks along while something plays there.
  let remotes: Remote[] = []
  let ticker: ReturnType<typeof setInterval> | null = null
  subscribeNow(handle.signal, (next) => {
    remotes = next
    let moving = next.some((r) => r.playing)
    if (moving && !ticker) ticker = setInterval(() => handle.update(), 1000)
    if (!moving && ticker) {
      clearInterval(ticker)
      ticker = null
    }
    handle.update()
  })
  handle.signal.addEventListener('abort', () => ticker && clearInterval(ticker))

  // The speed button steps through the speeds.
  let nextSpeed = () => {
    let i = SPEEDS.indexOf(state.speed)
    setSpeed(SPEEDS[(i + 1) % SPEEDS.length])
  }
  return () => {
    // Pages can change Up next (add / remove buttons, Clear); reload it whenever the server sends a page,
    // including the same page again after a button (page is new for every page the server renders).
    if (typeof window !== 'undefined' && handle.props.page !== seenPage) {
      seenPage = handle.props.page
      queueMicrotask(() => void refreshQueue())
    }
    let { session, position, total, playing, speed, queue } = state
    // Nothing loaded here: what plays on another device, if anything.
    if (!session) {
      let remote = remotes.find((r) => r.playing && r.href !== handle.props.path) ?? null
      return remote ? <ElsewhereBar remote={remote} /> : <div hidden />
    }
    // Songs have no play page of their own, so the bar stays everywhere for them.
    if (session.kind !== 'song' && handle.props.path === session.watchHref) return <div hidden />
    let done = total > 0 ? Math.min(100, (position / total) * 100) : 0
    let waiting = (queue ?? []).filter((entry) => entry.itemId !== session.itemId)
    // Podcasts and music have queues (the Queues panel, queues.tsx); books don't.
    let showQueue = session.kind === 'podcast' || session.kind === 'song'
    let song = session.kind === 'song'
    let repeat = session.music?.repeat ?? 'off'
    let nextRepeat: 'off' | 'all' | 'one' = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off'
    return (
      <section class="player" aria-label="Player">
        {state.caughtUp && <CatchUpNote caughtUp={state.caughtUp} />}
        <div class="player-line">
          <span style={`width: ${done.toFixed(2)}%`} />
        </div>
        <div class="player-main">
          <a href={session.watchHref} class="player-cover" style={`background: ${tileColour(session.title)}`} aria-hidden="true" tabIndex={-1}>
            {session.cover ? <img src={session.cover} alt="" /> : session.title.slice(0, 1).toUpperCase()}
          </a>
          <div class="player-text">
            <a href={session.watchHref}>{session.mix ? (session.chapters[state.chapter]?.title ?? session.title) : session.title}</a>
            {state.error ? (
              <span class="error" title={state.error}>
                Can't play
              </span>
            ) : (
              <span>
                {session.mix ? `${session.title} · ` : session.subtitle && `${session.subtitle} · `}
                {formatTime(position)} / {formatTime(total)}
              </span>
            )}
            {state.elsewhere && !playing && <ElsewhereLine remote={state.elsewhere} />}
          </div>
          <div class="player-controls">
            {song ? (
              <>
                <button
                  type="button"
                  class={session.music?.shuffle ? 'skip on' : 'skip'}
                  aria-pressed={session.music?.shuffle ? 'true' : 'false'}
                  aria-label={session.music?.shuffle ? 'Shuffle is on; press for a new order' : 'Shuffle'}
                  title={session.music?.shuffle ? 'Shuffle is on: press for a new order' : 'Shuffle'}
                  disabled={!session.music || session.mix}
                  mix={on('click', () => void musicMode({ shuffle: true }))}
                >
                  <Icon name="shuffle" size={18} />
                </button>
                <button type="button" class="skip" aria-label="Previous song" mix={on('click', () => void musicStep('previous'))}>
                  <Icon name="previous" size={18} />
                </button>
                <button type="button" class="play primary" aria-label={playing ? 'Pause' : 'Play'} mix={on('click', toggle)}>
                  <PlayIcon playing={playing} />
                </button>
                <button type="button" class="skip keep" aria-label="Next song" disabled={!session.music} mix={on('click', () => void musicStep('next'))}>
                  <Icon name="next" size={18} />
                </button>
                <button
                  type="button"
                  class={repeat !== 'off' ? 'skip on' : 'skip'}
                  aria-label={repeat === 'off' ? 'Repeat is off' : repeat === 'all' ? 'Repeating the list' : 'Repeating this song'}
                  title={repeat === 'off' ? 'Repeat' : repeat === 'all' ? 'Repeating the list (press: this song)' : 'Repeating this song (press: off)'}
                  disabled={!session.music || session.mix}
                  mix={on('click', () => void musicMode({ repeat: nextRepeat }))}
                >
                  <Icon name={repeat === 'one' ? 'repeat-one' : 'repeat'} size={18} />
                </button>
              </>
            ) : (
              <>
                <button type="button" class="skip" aria-label="Back 30 seconds" mix={on('click', () => skip(-30))}>
                  −30
                </button>
                {state.elsewhere?.playing && !playing ? (
                  <button type="button" class="play-here" mix={on('click', playHere)}>
                    <PlayIcon playing={false} /> Play here
                  </button>
                ) : (
                  <button type="button" class="play primary" aria-label={playing ? 'Pause' : 'Play'} mix={on('click', toggle)}>
                    <PlayIcon playing={playing} />
                  </button>
                )}
                <button type="button" class="skip" aria-label="Forward 30 seconds" mix={on('click', () => skip(30))}>
                  +30
                </button>
                <button type="button" class="speed" aria-label={`Speed ${speed}×, change`} mix={on('click', nextSpeed)}>
                  {speed}×
                </button>
              </>
            )}
            <VolumeControl volume={state.volume} muted={state.muted} />
            {showQueue && (
              <button
                type="button"
                class="queue-button"
                aria-label={song ? 'Queues' : `Queue, ${waiting.length} ${waiting.length === 1 ? 'episode' : 'episodes'}`}
                mix={on('click', () => openQueues(song ? 'music' : 'podcasts'))}
              >
                <Icon name="queue" size={16} />
                {!song && waiting.length}
              </button>
            )}
            {song && (
              <a
                href={`/music/add?${new URLSearchParams({ song: session.itemId, return_to: handle.props.path })}`}
                class="button skip add-to-playlist"
                aria-label={`Add ${session.title} to a playlist`}
                title="Add to playlist"
              >
                <Icon name="plus" size={18} />
              </a>
            )}
            <button type="button" class="close" aria-label="Close player" mix={on('click', close)}>
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>
      </section>
    )
  }
})

// "Now playing" when this item is the one in the player; otherwise the label from the server.
export const PlayingLabel = clientEntry(import.meta.url, function PlayingLabel(handle: Handle<{ itemId: string; label: string }>) {
  let mine = getState().session?.itemId === handle.props.itemId
  subscribe(handle.signal, (next) => {
    let now = next.session?.itemId === handle.props.itemId
    if (now !== mine) {
      mine = now
      handle.update()
    }
  })
  return () => <span>{mine ? 'Now playing' : handle.props.label}</span>
})

// A play button for an episode that starts it right here in the player bar instead of opening its
// play page. Pauses and resumes when it's the one playing. Without JavaScript it's a plain link to
// the play page; Ctrl/Cmd-click still opens that page in a new tab.
export const PlayHere = clientEntry(
  import.meta.url,
  function PlayHere(handle: Handle<{ itemId: string; href: string; title: string; text?: string; class?: string; size?: number }>) {
    let state = getState()
    let mine = state.session?.itemId === handle.props.itemId
    let playing = mine && state.playing
    subscribe(handle.signal, (next) => {
      let nowMine = next.session?.itemId === handle.props.itemId
      let nowPlaying = nowMine && next.playing
      if (nowMine !== mine || nowPlaying !== playing) {
        mine = nowMine
        playing = nowPlaying
        handle.update()
      }
    })
    function click(event: Event) {
      if (!(event instanceof MouseEvent)) return
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return
      event.preventDefault()
      if (mine) toggle()
      else void playItem(handle.props.itemId, { autoplay: true })
    }
    return () => {
      let { href, title, text, size = 13 } = handle.props
      // Opened as a link (a new tab, no script yet): the page starts it, since this is a Play button.
      let playHref = `${href}${href.includes('?') ? '&' : '?'}play=1`
      return (
        <a
          href={playHref}
          class={handle.props.class ?? 'button play-button'}
          aria-label={text ? undefined : `${playing ? 'Pause' : 'Play'} ${title}`}
          mix={on('click', (event) => click(event))}
        >
          <PlayIcon playing={playing} size={size} />
          {text && (playing ? 'Pause' : text)}
        </a>
      )
    }
  },
)

// On an item's page: it's playing (or paused) on another device right now, at this point. Videos only say
// so; nothing moves by itself. "Watch from" starts here at that point and pauses the other one.
export const PlayingElsewhere = clientEntry(import.meta.url, function PlayingElsewhere(handle: Handle<{ itemId: string; href: string }>) {
  let remote: Remote | null = null
  let ticker: ReturnType<typeof setInterval> | null = null
  subscribeNow(handle.signal, (next) => {
    remote = next.filter((r) => r.itemId === handle.props.itemId).sort((a, b) => b.at - a.at)[0] ?? null
    if (remote?.playing && !ticker) ticker = setInterval(() => handle.update(), 1000)
    if (!remote?.playing && ticker) {
      clearInterval(ticker)
      ticker = null
    }
    handle.update()
  })
  handle.signal.addEventListener('abort', () => ticker && clearInterval(ticker))
  return () => {
    if (!remote) return <span hidden />
    let at = Math.floor(livePosition(remote))
    let other = remote
    let video = other.kind === 'video'
    return (
      <div class="playing-elsewhere" role="status">
        <span class={other.playing ? 'elsewhere live' : 'elsewhere'}>
          {other.playing ? (video ? 'Being watched' : 'Playing') : 'Paused'} on {other.deviceName}
        </span>
        <span>{other.playing ? `At ${formatTime(at)} right now` : `At ${formatTime(at)}`}</span>
        <a class="button" href={`${handle.props.href}?t=${at}`} mix={on('click', () => {
          if (other.playing) pauseOther(other.deviceId)
        })}>
          {video ? 'Watch' : 'Play'} from {formatTime(at)} here
        </a>
      </div>
    )
  }
})

