import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { Icon, PlayIcon, tileColour } from './icons.tsx'
import {
  continueMusic,
  getMusicChanges,
  getState,
  musicMode,
  noteMusicChange,
  playItem,
  playMusicAt,
  playQueuedSong,
  refreshQueue,
  removeFromQueue,
  subscribe,
} from './player-store.ts'
import type { PlayerState } from './player-store.ts'

// The queues: one per kind, Music and Podcasts, in one panel. It opens from the queue
// button in the player bar (on what's playing) and from the button next to the bell (always there).
// Continue on a tab switches the player to that queue where it stopped; the other one waits.

type Tab = 'music' | 'podcasts'

// Opens (or closes) the panel, on a tab; anything on the page can ask.
export function openQueues(tab?: Tab) {
  window.dispatchEvent(new CustomEvent('tms-queues', { detail: { tab } }))
}

interface QueueSong {
  queueId: string | null
  at?: number
  songId: string
  title: string
  artist: string | null
  cover: string | null
}

interface MusicView {
  now: (QueueSong & { position: number; duration: number; label: string; href: string | null; shuffle: boolean; repeat: 'off' | 'all' | 'one' }) | null
  queue: QueueSong[]
  then: QueueSong[]
  more: number
}

async function loadMusic(count = 25): Promise<MusicView | null> {
  let response = await fetch(`/music/queue?count=${count}`, { cache: 'no-store' }).catch(() => null)
  return response?.ok ? ((await response.json()) as MusicView) : null
}

function time(seconds: number): string {
  let s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Thumb(handle: Handle<{ title: string; cover: string | null }>) {
  return () => (
    <span class="player-cover queue-cover" style={`background: ${tileColour(handle.props.title)}`} aria-hidden="true">
      {handle.props.cover ? <img src={handle.props.cover} alt="" /> : handle.props.title.slice(0, 1).toUpperCase()}
    </span>
  )
}

export const QueuesPanel = clientEntry(import.meta.url, function QueuesPanel(handle: Handle<{ page: string }>) {
  let state: PlayerState = getState()
  let open = false
  let tab: Tab = 'music'
  let music: MusicView | null = null
  // How many upcoming songs are shown; Show more adds 25.
  let thenCount = 25
  let seenChanges = getMusicChanges()
  let seenPage: string | null = null

  let reload = async () => {
    music = await loadMusic(thenCount)
    handle.update()
  }
  subscribe(handle.signal, (next) => {
    state = next
    if (getMusicChanges() !== seenChanges) {
      seenChanges = getMusicChanges()
      if (open) void reload()
    }
    handle.update()
  })
  if (typeof window !== 'undefined') {
    window.addEventListener(
      'tms-queues',
      (event) => {
        let wanted = (event as CustomEvent<{ tab?: Tab }>).detail?.tab
        open = wanted && wanted !== tab ? true : !open
        tab = wanted ?? (state.session?.kind === 'podcast' ? 'podcasts' : 'music')
        if (open) {
          void reload()
          void refreshQueue()
        }
        handle.update()
      },
      { signal: handle.signal },
    )
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && open) {
        open = false
        handle.update()
      }
    }, { signal: handle.signal })
  }

  // The song playing and the queue as a new playlist; then its page opens.
  let saveQueue = async () => {
    let response = await fetch('/music/queue/save', { method: 'POST', body: new FormData() }).catch(() => null)
    if (!response?.ok) return
    let { href } = (await response.json()) as { href: string }
    open = false
    location.assign(href)
  }

  let post = async (url: string) => {
    await fetch(url, { method: 'POST', body: new FormData() }).catch(() => null)
    noteMusicChange()
    await reload()
  }

  return () => {
    // A page with Play next / Add to queue buttons changed the queue: load it again.
    if (typeof window !== 'undefined' && handle.props.page !== seenPage) {
      seenPage = handle.props.page
      if (open) queueMicrotask(() => void reload())
    }
    if (!open) return <div hidden />
    let session = state.session
    let musicPlaying = session?.kind === 'song'
    let podcastPlaying = session?.kind === 'podcast'
    let episodes = (state.queue ?? []).filter((entry) => entry.itemId !== session?.itemId)
    let firstEpisode = state.queue?.[0] ?? null
    let label = (kind: Tab) => {
      let mine = kind === 'music' ? musicPlaying : podcastPlaying
      return mine ? (state.playing ? 'playing' : 'paused') : null
    }
    let now = music?.now ?? null
    return (
      <section class={session ? 'queues-panel above-player' : 'queues-panel'} aria-label="Queues">
        <div class="queue-panel-head">
          <h2>Queues</h2>
          <button type="button" class="icon-action" aria-label="Close" mix={on('click', () => {
            open = false
            handle.update()
          })}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div role="tablist" aria-label="Queue" class="queues-tabs">
          {(['music', 'podcasts'] as Tab[]).map((kind) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab === kind ? 'true' : 'false'}
              mix={on('click', () => {
                tab = kind
                handle.update()
              })}
            >
              {kind === 'music' ? 'Music' : 'Podcasts'}
              {label(kind) && <span class="muted"> · {label(kind)}</span>}
            </button>
          ))}
        </div>

        {tab === 'music' && (
          <>
            {now ? (
              <div class="queue-now-playing">
                <Thumb title={now.title} cover={now.cover} />
                <span class="row-main">
                  <span class="eyebrow" style="color: var(--accent)">
                    {musicPlaying ? 'Now playing' : 'Where you were'}
                  </span>
                  <strong>{now.title}</strong>
                  <span class="muted">
                    {[now.artist, `from ${now.label}${now.shuffle ? ', shuffled' : ''}`, !musicPlaying && now.position > 5 ? `at ${time(now.position)}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {!musicPlaying ? (
                  <button type="button" class="button primary" mix={on('click', () => void continueMusic().then(reload))}>
                    <PlayIcon playing={false} size={13} />
                    Continue
                  </button>
                ) : (
                  <span class="queue-modes">
                    <button
                      type="button"
                      class={now.shuffle ? 'icon-action on' : 'icon-action'}
                      aria-pressed={now.shuffle ? 'true' : 'false'}
                      aria-label={now.shuffle ? 'Shuffle is on; press for a new order' : 'Shuffle'}
                      title="Shuffle"
                      mix={on('click', () => void musicMode({ shuffle: true }).then(reload))}
                    >
                      <Icon name="shuffle" size={16} />
                    </button>
                  </span>
                )}
              </div>
            ) : (
              <p class="muted">No music played yet. Press Play on a song, an album or an artist.</p>
            )}
            <div class="queue-panel-head">
              <h3>Your queue{music && music.queue.length > 0 && <span class="muted"> · {music.queue.length}</span>}</h3>
              {music && music.queue.length > 0 && (
                <span class="queue-panel-links">
                  <button type="button" class="link-button" mix={on('click', () => void saveQueue())}>
                    Save as playlist
                  </button>
                  <button type="button" class="link-button" mix={on('click', () => void post('/music/queue/clear'))}>
                    Clear queue
                  </button>
                </span>
              )}
            </div>
            {!music || music.queue.length === 0 ? (
              <p class="muted">Nothing queued. "Play next" and "Add to queue" are in each song's ⋯ menu.</p>
            ) : (
              <ol class="queue-list">
                {music.queue.map((song) => (
                  <li key={song.queueId!}>
                    <Thumb title={song.title} cover={song.cover} />
                    <button type="button" class="queue-play" mix={on('click', () => void playQueuedSong(song.queueId!).then(reload))}>
                      <strong>{song.title}</strong>
                      <span class="muted">{song.artist ?? ''}</span>
                    </button>
                    <button
                      type="button"
                      class="icon-action"
                      aria-label={`Take ${song.title} out of the queue`}
                      mix={on('click', () => void post(`/music/queue/${song.queueId}/remove`))}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {now && music && music.then.length > 0 && (
              <>
                <h3 class="muted">
                  Then, from {now.label}
                  {now.shuffle ? ' (shuffled)' : ''}
                </h3>
                <ol class="queue-list then">
                  {music.then.map((song, i) => (
                    <li key={`${song.songId}-${i}`}>
                      <Thumb title={song.title} cover={song.cover} />
                      <button type="button" class="queue-play" mix={on('click', () => void playMusicAt(song.at ?? 0).then(reload))}>
                        <strong>{song.title}</strong>
                        <span class="muted">{song.artist ?? ''}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                {music.more > 0 && (
                  <button
                    type="button"
                    class="link-button"
                    mix={on('click', () => {
                      thenCount += 25
                      void reload()
                    })}
                  >
                    Show more ({music.more} after these)
                  </button>
                )}
              </>
            )}
          </>
        )}

        {tab === 'podcasts' && (
          <>
            {podcastPlaying && session ? (
              <div class="queue-now-playing">
                <Thumb title={session.title} cover={session.cover ?? null} />
                <span class="row-main">
                  <span class="eyebrow" style="color: var(--accent)">
                    Now playing
                  </span>
                  <strong>{session.title}</strong>
                </span>
              </div>
            ) : (
              firstEpisode && (
                <div class="queue-now-playing">
                  <Thumb title={firstEpisode.title} cover={firstEpisode.cover} />
                  <span class="row-main">
                    <span class="eyebrow">{firstEpisode.position > 5 ? 'Where you were' : 'Next'}</span>
                    <strong>{firstEpisode.title}</strong>
                    <span class="muted">
                      {[firstEpisode.podcast, firstEpisode.position > 5 ? `at ${time(firstEpisode.position)}` : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <button type="button" class="button primary" mix={on('click', () => void playItem(firstEpisode!.itemId, { autoplay: true }))}>
                    <PlayIcon playing={false} size={13} />
                    Continue
                  </button>
                </div>
              )
            )}
            <div class="queue-panel-head">
              <h3>Up next</h3>
              <span class="queue-panel-links">
                {(state.queue ?? []).length > 0 && <a href={`/up-next/all/clear?return_to=${encodeURIComponent(location.pathname)}`}>Clear</a>}
                <a href="/podcasts">Open Podcasts</a>
              </span>
            </div>
            {(podcastPlaying ? episodes : episodes.slice(firstEpisode ? 1 : 0)).length === 0 ? (
              <p class="muted">Nothing queued. Add episodes from a podcast's page.</p>
            ) : (
              <ol class="queue-list">
                {(podcastPlaying ? episodes : episodes.slice(firstEpisode ? 1 : 0)).map((entry) => (
                  <li key={entry.itemId}>
                    <Thumb title={entry.title} cover={entry.cover} />
                    <button type="button" class="queue-play" mix={on('click', () => void playItem(entry.itemId, { autoplay: true }))}>
                      <strong>{entry.title}</strong>
                      <span class="muted">{[entry.podcast, entry.downloaded ? 'Downloaded' : null].filter(Boolean).join(' · ')}</span>
                    </button>
                    <button
                      type="button"
                      class="icon-action"
                      aria-label={`Remove ${entry.title} from the queue`}
                      mix={on('click', () => void removeFromQueue(entry.itemId))}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </section>
    )
  }
})

// The button next to the bell: opens the queues from any page, with how many are waiting in them.
export const QueuesButton = clientEntry(import.meta.url, function QueuesButton(handle: Handle<{ page: string }>) {
  let waiting: number | null = null
  let seenChanges = getMusicChanges()
  let seenQueue = -1
  let seenPage: string | null = null
  let count = async () => {
    let music = await loadMusic()
    let podcasts = getState().queue
    waiting = (music?.queue.length ?? 0) + (podcasts?.length ?? 0)
    handle.update()
  }
  subscribe(handle.signal, (next) => {
    let podcasts = next.queue?.length ?? -1
    if (getMusicChanges() !== seenChanges || podcasts !== seenQueue) {
      seenChanges = getMusicChanges()
      seenQueue = podcasts
      void count()
    }
  })
  return () => {
    if (typeof window !== 'undefined' && handle.props.page !== seenPage) {
      seenPage = handle.props.page
      queueMicrotask(() => void count())
    }
    return (
      <button
        type="button"
        class="button icon-button queues-button"
        aria-label={waiting ? `Queues, ${waiting} waiting` : 'Queues'}
        title="Queues"
        mix={on('click', () => openQueues())}
      >
        <Icon name="queue" size={20} />
        {waiting ? <span class="queues-count">{waiting}</span> : null}
      </button>
    )
  }
})

