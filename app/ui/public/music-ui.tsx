import { clientEntry, navigate, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { Icon, PlayIcon } from './icons.tsx'
import { continueMusic, getState, playMusic, subscribe, toggle } from './player-store.ts'

// Music's buttons: they start a list in the shared player; the server keeps the list,
// shuffle, repeat and the queue (app/data/music-player.ts).

// Play (or Shuffle) a list: from one of its songs, or from its start. On a song that's playing, it pauses
// and resumes it instead.
export const MusicPlay = clientEntry(
  import.meta.url,
  function MusicPlay(handle: Handle<{ list: string; songId?: string; shuffle?: boolean; title: string; text?: string; class?: string }>) {
    let state = getState()
    let mine = Boolean(handle.props.songId) && state.session?.itemId === handle.props.songId
    let playing = mine && state.playing
    let busy = false
    subscribe(handle.signal, (next) => {
      let nowMine = Boolean(handle.props.songId) && next.session?.itemId === handle.props.songId
      let nowPlaying = nowMine && next.playing
      if (nowMine !== mine || nowPlaying !== playing) {
        mine = nowMine
        playing = nowPlaying
        handle.update()
      }
    })
    let click = async () => {
      if (mine) return toggle()
      if (busy) return
      busy = true
      handle.update()
      await playMusic(handle.props.list, { songId: handle.props.songId, shuffle: handle.props.shuffle })
      busy = false
      handle.update()
    }
    return () => {
      let { title, text, shuffle } = handle.props
      let label = shuffle ? `Shuffle ${title}` : `${playing ? 'Pause' : 'Play'} ${title}`
      return (
        <button
          type="button"
          class={handle.props.class ?? 'button play-button'}
          aria-label={text ? undefined : label}
          title={text ? undefined : label}
          disabled={busy}
          mix={on('click', () => void click())}
        >
          {shuffle ? <Icon name="shuffle" size={16} /> : <PlayIcon playing={playing} size={13} />}
          {text && (playing ? 'Pause' : text)}
        </button>
      )
    }
  },
)

// Continue: the music last listened to, where it stopped (on any device).
export const MusicContinue = clientEntry(import.meta.url, function MusicContinue(handle: Handle<{ songId: string }>) {
  let state = getState()
  let mine = state.session?.itemId === handle.props.songId
  let playing = mine && state.playing
  subscribe(handle.signal, (next) => {
    let nowMine = next.session?.itemId === handle.props.songId
    let nowPlaying = nowMine && next.playing
    if (nowMine !== mine || nowPlaying !== playing) {
      mine = nowMine
      playing = nowPlaying
      handle.update()
    }
  })
  return () => (
    <button type="button" class="button primary" mix={on('click', () => void (mine ? toggle() : continueMusic()))}>
      <PlayIcon playing={playing} size={14} />
      {playing ? 'Pause' : 'Continue'}
    </button>
  )
})

// "Show more" under a long list of songs: loads the next part as the list's end comes near (the page again,
// with more rows, keeping the scroll). A plain link where that can't be done.
export const MoreSongs = clientEntry(import.meta.url, function MoreSongs(handle: Handle<{ href: string; left: number }>) {
  let loading = false
  // Looked at again after each part, so the next one loads too when the end is still near.
  let watch: (() => void) | null = null
  let more = () => {
    if (loading) return
    loading = true
    handle.update()
    void navigate(handle.props.href, { history: 'replace', resetScroll: false })
      .catch(() => {})
      .finally(() => {
        loading = false
        handle.update()
        watch?.()
      })
  }
  let attach = (node: HTMLElement, signal: AbortSignal) => {
    if (!('navigation' in window) || typeof IntersectionObserver === 'undefined') return
    let observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && more(), { rootMargin: '800px 0px' })
    observer.observe(node)
    watch = () => {
      observer.unobserve(node)
      observer.observe(node)
    }
    signal.addEventListener('abort', () => observer.disconnect())
  }
  return () => (
    <p class="more-songs" mix={ref(attach)}>
      <a
        href={handle.props.href}
        class="button quiet"
        data-rmx-reset-scroll="false"
        mix={on('click', (event) => {
          if (!('navigation' in window)) return
          event.preventDefault()
          more()
        })}
      >
        {loading ? 'Loading…' : `Show more (${handle.props.left} left)`}
      </a>
    </p>
  )
})
