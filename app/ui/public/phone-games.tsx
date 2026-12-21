import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import { Icon } from './icons.tsx'
import { deviceWord, errorText } from './client.ts'

// Games on this phone, in the TMS app. One kind: a game played on the phone stays there just as if it
// was downloaded, until it's removed; nothing is removed by itself. The app provides tmsApp.games; older
// apps have no download(), and then nothing here shows.

export interface PhoneGame {
  fileId: string
  gameId: string
  title: string
  console: string
  core: string
  romUrl: string
  cover: string | null
  playedAt: number | null
  // Older apps of the first version: 'played' or 'downloaded'; both shown the same now.
  kind?: 'played' | 'downloaded'
  status: 'downloading' | 'unpacking' | 'ready' | 'failed'
  percent: number | null
  error: string | null
  // Bytes on the phone: the unpacked game, its cover and saves.
  size: number
  // A quick save only on this phone, and an in-game save not yet sent to TMS.
  hasQuickSave: boolean
  pendingSave: boolean
}

// What play() takes, and download() too.
export interface PhoneGameOptions {
  romUrl: string
  fileId: string
  saveId: string
  core: string
  title: string
  gameId: string
  console: string
  coverUrl: string | null
  // PS2: the owner's BIOS files, kept with the game.
  keyUrls?: string[]
}

interface GamesApi {
  download(options: PhoneGameOptions): Promise<void>
  list(): Promise<PhoneGame[]>
  onChange(callback: () => void): () => void
  remove(fileId: string): Promise<void>
}

function gamesApi(): GamesApi | null {
  if (typeof window === 'undefined') return null
  let games = (window as { tmsApp?: { games?: Partial<GamesApi> } }).tmsApp?.games
  return games && typeof games.download === 'function' && typeof games.list === 'function' ? (games as GamesApi) : null
}

// --- One shared copy of the list for every component on the page ---

let list: PhoneGame[] | null = null
const listeners = new Set<() => void>()
let stopListening: (() => void) | null = null
let problem: string | null = null

async function refresh() {
  let api = gamesApi()
  if (!api) return
  try {
    list = await api.list()
  } catch {
    list = list ?? []
  }
  for (let listener of listeners) listener()
}

function watch(signal: AbortSignal, listener: () => void) {
  if (!gamesApi()) return
  listeners.add(listener)
  if (!stopListening) {
    stopListening = gamesApi()!.onChange(() => void refresh())
    void refresh()
  } else if (list) setTimeout(listener, 0)
  signal.addEventListener('abort', () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopListening?.()
      stopListening = null
    }
  })
}

async function act(run: (api: GamesApi) => Promise<void>) {
  let api = gamesApi()
  if (!api) return
  problem = null
  try {
    await run(api)
  } catch (error) {
    problem = errorText(error)
  }
  await refresh()
}

export function size(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

// "On this phone" / "Downloading · 41%".
export function gameState(game: PhoneGame): string {
  if (game.status === 'downloading') return `Downloading${game.percent !== null ? ` · ${game.percent}%` : ''}`
  if (game.status === 'unpacking') return `Unpacking${game.percent !== null ? ` · ${game.percent}%` : ''}`
  if (game.status === 'failed') return `Didn't download${game.error ? `: ${game.error}` : ''}`
  return `On this ${deviceWord()}`
}

function removeText(game: PhoneGame): string {
  let parts = [`Frees ${size(game.size)}. The game stays on your server.`]
  if (game.hasQuickSave) parts.push(`The quick save on this ${deviceWord()} goes too.`)
  if (game.pendingSave) parts.push(`Your latest progress isn’t in TMS yet, so it’s kept on the ${deviceWord()} until it is.`)
  return parts.join(' ')
}

function ConfirmRemove(handle: Handle<{ game: PhoneGame; onCancel: () => void }>) {
  return () => {
    let { game, onCancel } = handle.props
    return (
      <div class="sheet-backdrop" mix={on('click', (event) => {
          if (event.target === event.currentTarget) onCancel()
        })}>
        <div class="sheet" role="alertdialog" aria-modal="true" aria-label={`Remove from this ${deviceWord()}?`}>
          <h2>Remove {game.title} from this {deviceWord()}?</h2>
          <p class="muted">{removeText(game)}</p>
          <div class="sheet-buttons">
            <button type="button" class="quiet" mix={on('click', onCancel)}>
              Cancel
            </button>
            <button type="button" class="primary" mix={on('click', () => {
                onCancel()
                void act((api) => api.remove(game.fileId))
              })}>
              Remove
            </button>
          </div>
        </div>
      </div>
    )
  }
}

// --- On a game's page: "Download to phone", or what's on the phone ---

export const PhoneGameDownload = clientEntry(
  import.meta.url,
  function PhoneGameDownload(handle: Handle<{ options: PhoneGameOptions; bytes: number | null; compact?: boolean }>) {
    let confirming = false
    watch(handle.signal, () => handle.update())

    return () => {
      let { options, bytes, compact } = handle.props
      if (!gamesApi() || list === null) return null
      let game = list.find((g) => g.fileId === options.fileId)
      let absolute = (url: string) => new URL(url, window.location.href).href
      let download = () =>
        void act((api) => api.download({ ...options, romUrl: absolute(options.romUrl), coverUrl: options.coverUrl ? absolute(options.coverUrl) : null, keyUrls: options.keyUrls?.map(absolute) }))
      let confirm = confirming && game && <ConfirmRemove game={game} onCancel={() => {
            confirming = false
            handle.update()
          }} />
      let remove = (
        <button type="button" class={compact ? 'link-button' : 'quiet'} mix={on('click', () => {
            confirming = true
            handle.update()
          })}>
          Remove from {deviceWord()}
        </button>
      )

      if (!game) {
        return (
          <span class="download-state">
            <button type="button" class={compact ? 'link-button' : 'button quiet big'} mix={on('click', download)}>
              {!compact && <Icon name="offline" />}
              Download{bytes ? ` · ${size(bytes)}` : ''}
            </button>
            {problem && <span class="error">{problem}</span>}
          </span>
        )
      }
      if (game.status === 'downloading' || game.status === 'unpacking') {
        return (
          <span class="download-state">
            <span class="download-progress">
              <strong>{gameState(game)}</strong>
              <span class="progress-bar">
                <span style={`width: ${game.percent ?? 0}%`} />
              </span>
            </span>
            <button type="button" class="icon-action" aria-label="Stop downloading" title="Stop downloading" mix={on('click', () => void act((api) => api.remove(game.fileId)))}>
              <Icon name="close" />
            </button>
          </span>
        )
      }
      if (game.status === 'failed') {
        return (
          <span class="download-state">
            <span class="error">{gameState(game)}</span>
            <button type="button" class="quiet" mix={on('click', download)}>
              Try again
            </button>
            <button type="button" class={compact ? 'link-button' : 'quiet'} mix={on('click', () => void act((api) => api.remove(game.fileId)))}>
              Remove
            </button>
          </span>
        )
      }
      return (
        <span class="download-state">
          <span class="on-device">
            <Icon name="check" />
            {gameState(game)}
          </span>
          {remove}
          {confirm}
        </span>
      )
    }
  },
)

// --- The Downloads page's Games ---

export const PhoneGamesSection = clientEntry(import.meta.url, function PhoneGamesSection(handle: Handle) {
  let confirming: PhoneGame | null = null
  watch(handle.signal, () => handle.update())

  return () => {
    if (!gamesApi() || list === null || list.length === 0) return null
    let total = list.reduce((sum, game) => sum + game.size, 0)
    return (
      <section aria-label={`Games on this ${deviceWord()}`} class="phone-games">
        <h2>Games</h2>
        <p class="muted">{size(total)}. A game you play or download stays on this {deviceWord()} until you remove it.</p>
        {problem && <p class="error">{problem}</p>}
        <ol class="rows">
          {list.map((game) => (
            <li key={game.fileId} class="row">
              {game.cover ? <img class="row-thumb" src={game.cover} alt="" /> : <span class="row-thumb" />}
              <span class="row-main">
                <strong>{game.title}</strong>
                <span class={game.status === 'failed' ? 'error' : 'muted'}>
                  {gameState(game)}
                  {game.status === 'ready' ? ` · ${size(game.size)}` : ''}
                </span>
              </span>
              <button
                type="button"
                class="icon-action"
                aria-label={`Remove ${game.title} from this ${deviceWord()}`}
                mix={on('click', () => {
                  if (game.status === 'ready') {
                    confirming = game
                    handle.update()
                  } else void act((api) => api.remove(game.fileId))
                })}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ol>
        {confirming && (
          <ConfirmRemove
            game={confirming}
            onCancel={() => {
              confirming = null
              handle.update()
            }}
          />
        )}
      </section>
    )
  }
})
