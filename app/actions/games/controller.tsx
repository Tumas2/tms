import * as path from 'node:path'
import type { Handle } from 'remix/component'
import { openLazyFile } from 'remix/fs'
import { redirect } from 'remix/response/redirect'
import { createFileResponse } from 'remix/response/file'
import { createController } from 'remix/router'
import type { Database } from 'remix/data-table'

import { consoleById, playCore } from '../../data/consoles.ts'
import { PhoneGameDownload } from '../../ui/public/phone-games.tsx'
import type { PhoneGameOptions } from '../../ui/public/phone-games.tsx'
import { consoleCounts, defaultRomFile, gameFileKindLabel, listGameCards, loadGame, otherNames, saveFileId, versionTitle } from '../../data/games.ts'
import type { GameCard, GameData } from '../../data/games.ts'
import { currentDeviceId, deviceSeen, isDeviceId, listDevices } from '../../data/devices.ts'
import { gameFiles, gameLibraries, users } from '../../data/tables.ts'
import type { GameFile, User } from '../../data/tables.ts'
import { ago, deviceLabel, isSaveKind, isStateKind, listStates, listUserSaves, MAX_PICTURE_BYTES, STATE_KINDS, MAX_SAVE_BYTES, readPicture, readSave, saveInfo, writePicture, writeSave } from '../../media/game-saves.ts'
import type { SaveInfo } from '../../media/game-saves.ts'
import { igdbSettings } from '../../media/igdb.ts'
import { hasPs2Bios, ps2Bios, readPs2Bios } from '../../media/ps2-bios.ts'
import { isSwitchKeyFile, readSwitchKey, switchKeys } from '../../media/switch-keys.ts'
import { cueFiles, storedZip } from '../../media/zip.ts'
import { routes } from '../../routes.ts'
import { Card, Cover, CoverBadge, ListControls, pick } from '../../ui/cards.tsx'
import type { Choice } from '../../ui/cards.tsx'
import { ConsoleIcon } from '../../ui/console-icon.tsx'
import { formatSize } from '../../ui/format.ts'
import { Document } from '../document.tsx'
import { GamePlayer } from './public/game-player.tsx'

// Games: the section with every game, a console at a time if picked, a page per
// game, playing one in TMS (EmulatorJS, see public/game-player.tsx), and its saves on the server.

// "Also known as" on a game's page: popular games have dozens of names (every language).
const MAX_OTHER_NAMES = 6

const SORTS: Choice[] = [
  // A new random order each time, like Movies and Shows.
  { value: 'random', label: 'Random' },
  { value: 'title', label: 'Title' },
  { value: 'added', label: 'Recently added' },
]

function shuffled<T>(list: T[]): T[] {
  let copy = [...list]
  for (let i = copy.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

interface ContinueCard {
  card: GameCard
  fileId: string
  latest: SaveInfo
}

function savedLine(info: SaveInfo): string {
  return `Saved ${deviceLabel(info.device)} · ${ago(info.updatedAt)}`
}

function GamesPage(
  handle: Handle<{
    cards: GameCard[]
    counts: { id: string; count: number }[]
    console: string | null
    sort: string
    total: number
    needsKeys: boolean
    continuing: ContinueCard[]
  }>,
) {
  return () => {
    let { cards, counts, console, sort, total, needsKeys, continuing } = handle.props
    let path = routes.gamePages.index.href()
    let chipHref = (id: string | null) => {
      let params = new URLSearchParams()
      if (id) params.set('console', id)
      if (sort !== SORTS[0].value) params.set('sort', sort)
      let query = params.toString()
      return query ? `${path}?${query}` : path
    }
    return (
      <Document title="Games" nav="games">
        <div class="page-head">
          <div>
            <h1>Games</h1>
            <p>
              {console ? `${cards.length} ${consoleById(console).name} ${cards.length === 1 ? 'game' : 'games'} · ` : ''}
              {total} {total === 1 ? 'game' : 'games'}
            </p>
          </div>
          <ListControls path={path} sorts={SORTS} sort={sort} keep={console ? { console } : undefined} />
        </div>

        {needsKeys && total > 0 && (
          <p class="note">
            Covers and descriptions come from IGDB: add its keys in <a href={routes.manage.online.href()}>Manage › Online info</a>.
          </p>
        )}

        {continuing.length > 0 && console === null && (
          <section aria-label="Continue playing">
            <h2>Continue playing</h2>
            <div class="grid">
              {continuing.map(({ card, latest }) => (
                <Card key={card.game.id} href={routes.gamePages.show.href({ gameId: card.game.id })} title={card.game.title} sub={savedLine(latest)}>
                  <Cover title={card.game.title} shape="poster" imageId={card.coverId ?? undefined}>
                    <CoverBadge>
                      <span class="console-badge">
                        <ConsoleIcon console={card.game.console} size={16} />
                        {consoleById(card.game.console).short}
                      </span>
                    </CoverBadge>
                  </Cover>
                </Card>
              ))}
            </div>
          </section>
        )}

        {counts.length > 1 && (
          <nav aria-label="Consoles" class="chips console-chips">
            <a href={chipHref(null)} aria-current={console === null ? 'true' : undefined}>
              All <span class="chip-number">{total}</span>
            </a>
            {counts.map(({ id, count }) => (
              <a key={id} href={chipHref(id)} aria-current={console === id ? 'true' : undefined}>
                <ConsoleIcon console={id} />
                {consoleById(id).name} <span class="chip-number">{count}</span>
              </a>
            ))}
          </nav>
        )}

        {total === 0 ? (
          <p>
            No games yet. Add a folder with games in <a href={routes.manage.libraries.index.href()}>Manage › Libraries</a> (type Games) and
            scan it.
          </p>
        ) : (
          <div class="grid">
            {cards.map(({ game, coverId, missing }) => (
              <Card
                key={game.id}
                href={routes.gamePages.show.href({ gameId: game.id })}
                title={game.title}
                sub={[game.year, missing && 'Missing'].filter(Boolean).join(' · ') || undefined}
                dim={missing}
              >
                <Cover title={game.title} shape="poster" imageId={coverId ?? undefined}>
                  <CoverBadge>
                    <span class="console-badge">
                      <ConsoleIcon console={game.console} size={16} />
                      {consoleById(game.console).short}
                    </span>
                  </CoverBadge>
                </Cover>
              </Card>
            ))}
          </div>
        )}
      </Document>
    )
  }
}

// Whose saves: the picked user, or ?user= (the box and the phone app fetch save states themselves,
// without the browser's cookie; TMS has no passwords, so this is no less safe than picking a user).
async function saveUser(context: { user: User | null; url: URL; db: Database }): Promise<User | null> {
  if (context.user) return context.user
  let id = context.url.searchParams.get('user')
  return id ? ((await context.db.find(users, id)) ?? null) : null
}

// The in-game save's address for a file: a game on several discs keeps one under Disc 1, and says
// which disc was played (?file=).
function sharedSaveUrl(file: GameFile, files: GameFile[]): string {
  let shared = saveFileId(file, files)
  let url = routes.gamePages.saveRead.href({ fileId: shared, kind: 'save' })
  return shared === file.id ? url : `${url}?file=${file.id}`
}

// One of the user's save states of a game, for the game's page (grouped by device).
interface GameState {
  fileId: string
  disc: string | null
  deviceId: string
  deviceName: string
  deviceKind: string
  slot: number
  updatedAt: number
  emulator: string | null
  picture: string | null
}

// "Save states · 6", folded away to save space; open, by device,
// this device first. A state starts the game from that moment.
function GameStates(handle: Handle<{ states: GameState[]; currentDevice: string | null; playHref: (fileId: string) => string }>) {
  return () => {
    let { states, currentDevice, playHref } = handle.props
    let byDevice = new Map<string, GameState[]>()
    for (let state of [...states].sort((a, b) => b.updatedAt - a.updatedAt)) {
      byDevice.set(state.deviceId, [...(byDevice.get(state.deviceId) ?? []), state])
    }
    let groups = [...byDevice.values()].sort((a, b) => Number(b[0].deviceId === currentDevice) - Number(a[0].deviceId === currentDevice))
    let newest = Math.max(...states.map((state) => state.updatedAt))
    return (
      <details class="game-states">
        <summary>
          <span class="game-states-text">
            <strong>Save states · {states.length}</strong>
            <span class="muted">
              On {byDevice.size === 1 ? '1 device' : `${byDevice.size} devices`} · newest {ago(newest)}
            </span>
          </span>
          <span class="game-states-thumbs" aria-hidden="true">
            {states
              .filter((state) => state.picture)
              .slice(0, 3)
              .map((state) => (
                <img src={state.picture!} alt="" />
              ))}
          </span>
        </summary>
        {/* A browser can't load the TMS apps' states, nor they its: said once. */}
        {currentDevice?.startsWith('web-') && states.some((state) => state.emulator && !state.emulator.startsWith('browser:')) && (
          <p class="muted game-states-note">Browser games can't load save states from the TMS apps (phone, TV box). In-game saves work everywhere.</p>
        )}
        {groups.map((group) => (
          <section class="game-states-device">
            <h3>
              {group[0].deviceId === currentDevice ? 'This device' : group[0].deviceName}
              <span class="muted"> · {group[0].deviceId === currentDevice ? group[0].deviceName : group[0].deviceKind === 'box' ? 'TMS box' : group[0].deviceKind}</span>
            </h3>
            <div class="game-states-grid">
              {group.map((state) => (
                <a href={`${playHref(state.fileId)}&state=${state.deviceId}:${state.slot}`} class="game-state">
                  {state.picture ? <img src={state.picture} alt="" /> : <span class="game-state-picture" />}
                  <span>
                    Slot {state.slot}
                    {state.disc ? ` · ${state.disc}` : ''} · {ago(state.updatedAt)}
                  </span>
                </a>
              ))}
            </div>
          </section>
        ))}
      </details>
    )
  }
}

function GamePage(handle: Handle<{ data: GameData; saves: Map<string, SaveInfo>; hasUser: boolean; states: GameState[]; currentDevice: string | null }>) {
  return () => {
    let { data, saves, hasUser, states, currentDevice } = handle.props
    let { game, files, libraries, images } = data
    let console = consoleById(game.console)
    let play = playCore(console.id)
    let playable = play !== null
    // Switch: only on the TMS box, and only with the owner's keys.
    let needsKeys = (console.id === 'switch' && !switchKeys().some((key) => key.name === 'prod.keys')) || (console.id === 'ps2' && !hasPs2Bios())
    let roms = files.filter((file) => file.kind === 'rom' && file.status === 'ok')
    // Play continues the version last played; else the default one.
    let lastPlayed = [...saves].sort((a, b) => b[1].updatedAt - a[1].updatedAt)[0]
    let playFile = (lastPlayed && roms.find((file) => file.id === lastPlayed[0])) || defaultRomFile(files)
    let playHref = (file: GameFile) => `${routes.gamePages.play.href({ gameId: game.id })}?file=${file.id}`
    // What the phone app needs to keep a version on the phone (the same as playing it there).
    let phoneOptions = (file: GameFile): PhoneGameOptions => ({
      romUrl: routes.gamePages.rom.href({ fileId: file.id, name: path.basename(file.relative_path).replace(/\.cue$/i, '.zip') }),
      fileId: file.id,
      saveId: saveFileId(file, files),
      core: play!.core,
      title: versionTitle(game.title, file),
      gameId: game.id,
      console: console.id,
      coverUrl: cover ? routes.images.show.href({ imageId: cover.id, size: 'small' }) : null,
      // PS2: the owner's BIOS, kept with the game for playing away from home.
      ...(console.id === 'ps2' ? { keyUrls: ps2Bios().map((bios) => routes.gamePages.ps2Bios.href({ name: bios.name })) } : {}),
    })
    // Phones play natively; Switch games only on the box.
    let phoneable = playable && !play?.boxOnly
    let playSave = playFile ? saves.get(playFile.id) : undefined
    let cover = images.find((image) => image.kind === 'cover')
    let root = (libraryId: string) => libraries.find((library) => library.id === libraryId)?.root_path ?? ''
    let crumbs = [
      { label: 'Games', href: routes.gamePages.index.href() },
      { label: console.name, href: `${routes.gamePages.index.href()}?console=${console.id}` },
      { label: game.title },
    ]
    return (
      <Document title={game.title} nav="games" crumbs={crumbs}>
        <section class="hero">
          <Cover title={game.title} shape="poster" imageId={cover?.id} large />
          <div class="hero-text">
            <span class="eyebrow console-eyebrow">
              <ConsoleIcon console={console.id} size={20} />
              {[console.name, game.year].filter(Boolean).join(' · ')}
            </span>
            <h1>{game.title}</h1>
            {otherNames(game).length > 0 && <p class="muted also-known">Also known as {otherNames(game).slice(0, MAX_OTHER_NAMES).join(' · ')}</p>}
            {game.genres && <p class="muted">{game.genres}</p>}
            {files.length > 0 && files.every((file) => file.status === 'missing') && (
              <p class="notice">
                <strong>The game's files weren't found in the last scan.</strong>
              </p>
            )}
            {playable && playFile && !needsKeys && (
              <div class="actions">
                <a href={playHref(playFile)} class="button primary big">
                  {playSave ? 'Continue' : 'Play'}
                </a>
                {playSave && <span class="muted">{savedLine(playSave)}</span>}
                {/* A game with several versions or discs: each row has its own, below. */}
                {phoneable && roms.length <= 1 && <PhoneGameDownload options={phoneOptions(playFile)} bytes={playFile.size} />}
                {!hasUser && !play?.appOnly && <span class="muted">No user picked: saves stay in this browser.</span>}
                {play?.boxOnly && <span class="muted">Plays on the TMS box only.</span>}
                {play?.appOnly && !play.boxOnly && <span class="muted">Plays in the TMS app, not in a browser.</span>}
              </div>
            )}
            {playable && !needsKeys && states.length > 0 && (
              <GameStates states={states} currentDevice={currentDevice} playHref={(fileId) => `${routes.gamePages.play.href({ gameId: game.id })}?file=${fileId}`} />
            )}
            {needsKeys && (
              <p class="notice">
                {console.id === 'ps2' ? 'PS2 games need the BIOS from your own PS2' : 'Switch games need the keys from your own Switch'}: add{' '}
                {console.id === 'ps2' ? 'it' : 'them'} in <a href={routes.manage.libraries.index.href()}>Manage › Libraries</a>.
              </p>
            )}
            {playable && !playFile && console.id === 'switch' && (
              <p class="muted">To play it, unpack it to an .xci or .nsp file in the Switch folder.</p>
            )}
            {!playable && console.rom && <p class="muted">{console.name} games don't play in TMS yet.</p>}
            {!playable && !console.rom && <p class="muted">Playing {console.name} games comes later: installing them, or streaming from your PC.</p>}
            {game.description && <p class="description">{game.description}</p>}
            {game.online_checked_at === null ? (
              <p class="muted">Getting its info from IGDB…</p>
            ) : (
              game.igdb_id === null && <p class="muted">IGDB didn't know this one by its file name.</p>
            )}
            <p class="actions">
              <a href={routes.gamePages.edit.index.href({ gameId: game.id })} class="button quiet">
                Edit
              </a>
              <a href={routes.gamePages.online.index.href({ gameId: game.id })} class="button quiet">
                {game.igdb_id === null ? 'Find online' : 'Not the right game? Find online'}
              </a>
            </p>

            <h2>{files.length === 1 ? 'File' : 'Versions and files'}</h2>
            {roms.some((file) => /\bDisc \d+\b/.test(file.label ?? '')) && (
              <p class="muted">The discs share one memory card: save at the end of a disc, then carry on from the next one.</p>
            )}
            <ul class="game-files">
              {files.map((file) => (
                <li key={file.id} class={file.status === 'missing' ? 'dim' : undefined}>
                  <strong>{file.label ?? gameFileKindLabel(file, console.id)}</strong>
                  <span class="muted">
                    {[file.label ? gameFileKindLabel(file, console.id) : null, formatSize(file.size), file.status === 'missing' && 'missing'].filter(Boolean).join(' · ')}
                  </span>
                  <span class="game-file-path">
                    {root(file.library_id)}/{file.relative_path}
                  </span>
                  {playable && roms.length > 1 && roms.includes(file) && (
                    <span class="game-file-play">
                      <a href={playHref(file)}>{saves.has(file.id) ? 'Continue this version' : 'Play this version'}</a>
                      {saves.has(file.id) && <span class="muted"> · {savedLine(saves.get(file.id)!)}</span>}
                    </span>
                  )}
                  {phoneable && roms.length > 1 && roms.includes(file) && (
                    <span class="game-file-play">
                      <PhoneGameDownload options={phoneOptions(file)} bytes={file.size} compact />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </Document>
    )
  }
}

export default createController(routes.gamePages, {
  actions: {
    async index(context) {
      let params = context.url.searchParams
      let all = await listGameCards(context.db)
      let counts = consoleCounts(all)
      let wanted = params.get('console')
      let console = wanted && counts.some((count) => count.id === wanted) ? wanted : null
      let sort = pick(params, 'sort', SORTS)
      let cards = console ? all.filter((card) => card.game.console === console) : all
      if (sort === 'random') cards = shuffled(cards)
      else if (sort === 'title') cards = [...cards].sort((a, b) => a.game.title.localeCompare(b.game.title))
      else cards = [...cards].sort((a, b) => b.game.created_at - a.game.created_at)
      let keys = await igdbSettings(context.db)
      // The user's games with saves, newest first.
      let continuing: ContinueCard[] = []
      if (context.user) {
        let files = await context.db.findMany(gameFiles)
        for (let { fileId: savedUnder, latest } of listUserSaves(context.user.id).slice(0, 12)) {
          // A shared memory card (several discs) is kept under Disc 1; Continue opens the disc played.
          let fileId = latest.fileId ?? savedUnder
          let file = files.find((f) => f.id === fileId)
          let card = file ? all.find((c) => c.game.id === file.game_id) : undefined
          if (card && !continuing.some((entry) => entry.card === card)) continuing.push({ card, fileId, latest })
        }
      }
      return context.render(
        <GamesPage
          cards={cards}
          counts={counts}
          console={console}
          sort={sort}
          total={all.length}
          needsKeys={!keys.clientId || !keys.hasSecret}
          continuing={continuing}
        />,
      )
    },
    async show(context) {
      let data = await loadGame(context.db, context.params.gameId)
      if (!data) return new Response('Game not found', { status: 404 })
      let saves = new Map<string, SaveInfo>()
      if (context.user) {
        for (let file of data.files) {
          // The in-game save counts for the disc it was last played on (discs share one, see saveFileId).
          let shared = saveFileId(file, data.files)
          let save = saveInfo(context.user.id, shared, 'save')
          let own = save && (save.fileId ?? shared) === file.id ? save : null
          if (own) saves.set(file.id, own)
        }
      }
      // The user's save states of this game, per device (this device's first, see GameStates).
      let states: GameState[] = []
      if (context.user) {
        let names = new Map((await listDevices(context.db)).map((device) => [device.id, device]))
        for (let file of data.files.filter((f) => f.kind === 'rom' && f.status === 'ok')) {
          for (let { deviceId, slots } of listStates(context.user.id, file.id)) {
            for (let { kind, info } of slots) {
              if (!info) continue
              let device = names.get(deviceId)
              states.push({
                fileId: file.id,
                disc: /\bDisc \d+\b/.exec(file.label ?? '')?.[0] ?? null,
                deviceId,
                deviceName: device?.name ?? 'A device TMS no longer knows',
                deviceKind: device?.kind ?? 'browser',
                slot: Number(kind.slice('state-'.length)),
                updatedAt: info.updatedAt,
                emulator: info.emulator ?? null,
                picture: info.picture ? `${routes.gamePages.pictureRead.href({ fileId: file.id, kind })}?device=${deviceId}&v=${info.updatedAt}` : null,
              })
            }
          }
        }
      }
      return context.render(
        <GamePage data={data} saves={saves} hasUser={Boolean(context.user)} states={states} currentDevice={currentDeviceId(context.request)} />,
      )
    },

    // Playing: the game full screen (?file= picks the version, else the default one).
    async play(context) {
      let data = await loadGame(context.db, context.params.gameId)
      if (!data) return new Response('Game not found', { status: 404 })
      let gameHref = routes.gamePages.show.href({ gameId: data.game.id })
      let play = playCore(data.game.console)
      let core = play?.core
      let wanted = context.url.searchParams.get('file')
      let file = data.files.find((f) => f.id === wanted && f.kind === 'rom' && f.status === 'ok') ?? defaultRomFile(data.files)
      if (!core || !file) return redirect(gameHref, 303)
      let userId = context.user?.id ?? null
      let coverId = data.images.find((image) => image.kind === 'cover')?.id ?? null
      let startWith: 'load' | null = context.url.searchParams.get('start') === 'load' ? 'load' : null
      // ?state=<device>:<slot>: start from that save state (the game's page).
      let picked = /^([0-9A-Za-z-]{8,64}):([1-8])$/.exec(context.url.searchParams.get('state') ?? '')
      let startState = picked ? { deviceId: picked[1], slot: Number(picked[2]) } : null
      let name = path.basename(file.relative_path)
      // A .cue comes with its .bin files, as a zip (rom below).
      let urlName = name.replace(/\.cue$/i, '.zip')
      return context.render(
        <Document title={data.game.title} bare>
          <GamePlayer
            title={versionTitle(data.game.title, file)}
            core={core}
            romUrl={routes.gamePages.rom.href({ fileId: file.id, name: urlName })}
            fileId={file.id}
            saveId={saveFileId(file, data.files)}
            romName={name}
            saveUrl={userId ? sharedSaveUrl(file, data.files) : null}
            statesUrl={userId ? routes.gamePages.states.href({ fileId: file.id }) : null}
            // ?user=: the box and the phone app fetch these themselves, without the browser's cookie.
            stateUrl={userId ? `${routes.gamePages.saveRead.href({ fileId: file.id, kind: 'KIND' })}?user=${userId}` : null}
            pictureUrl={userId ? `${routes.gamePages.pictureRead.href({ fileId: file.id, kind: 'KIND' })}?user=${userId}` : null}
            startWith={startWith}
            startState={startState}
            backHref={gameHref}
            ds={data.game.console === 'nds'}
            boxOnly={play?.boxOnly ?? false}
            appOnly={play?.appOnly ?? false}
            keyUrls={
              data.game.console === 'switch'
                ? switchKeys().map((key) => routes.gamePages.switchKey.href({ name: key.name }))
                : data.game.console === 'ps2'
                  ? ps2Bios().map((file) => routes.gamePages.ps2Bios.href({ name: file.name }))
                  : []
            }
            gameId={data.game.id}
            console={data.game.console}
            coverUrl={coverId ? routes.images.show.href({ imageId: coverId, size: 'small' }) : null}
          />
        </Document>,
      )
    },

    // A ROM file for the emulator, only from inside its games folder.
    async rom(context) {
      let file = await context.db.find(gameFiles, context.params.fileId)
      let library = file ? await context.db.find(gameLibraries, file.library_id) : null
      if (!file || !library || file.kind !== 'rom') return new Response('Not found', { status: 404 })
      let fullPath = path.resolve(library.root_path, file.relative_path)
      if (!fullPath.startsWith(library.root_path + path.sep)) return new Response('Not found', { status: 404 })
      // A disc as a .cue with its .bin files: all of them, as one zip.
      if (/\.cue$/i.test(fullPath)) {
        try {
          let zip = await storedZip([fullPath, ...(await cueFiles(fullPath))])
          return new Response(zip.stream, {
            headers: { 'content-type': 'application/zip', 'content-length': String(zip.size), 'cache-control': 'no-store' },
          })
        } catch {
          return new Response('Not found', { status: 404 })
        }
      }
      try {
        return await createFileResponse(openLazyFile(fullPath, { type: 'application/octet-stream' }), context.request, {
          acceptRanges: true,
          cacheControl: 'no-store',
          etag: false,
          lastModified: false,
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    },

    // The owner's PS2 BIOS files, for the TMS apps (copied into the emulator's BIOS folder).
    async ps2Bios(context) {
      let data = readPs2Bios(context.params.name)
      if (!data) return new Response('Not found', { status: 404 })
      return new Response(new Uint8Array(data), { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } })
    },

    // The owner's Switch keys, for the TMS box (copied there when a Switch game starts).
    async switchKey(context) {
      let name = context.params.name
      let data = isSwitchKeyFile(name) ? readSwitchKey(name) : null
      if (!data) return new Response('Not found', { status: 404 })
      return new Response(new Uint8Array(data), { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } })
    },

    // The active user's save of a game file: the game's own ("save") or a quick save ("state-1").
    async saveRead(context) {
      let { fileId, kind } = context.params
      let user = await saveUser(context)
      if (!user) return new Response('No user picked', { status: 400 })
      if (!isSaveKind(kind)) return new Response('Not found', { status: 404 })
      let device = context.url.searchParams.get('device')
      let data = readSave(user.id, fileId, kind, device)
      if (!data) return new Response('No save yet', { status: 404 })
      // When TMS got it: an app with a save made away from home sends that one only when it's newer
      // (the newest wins).
      let savedAt = saveInfo(user.id, fileId, kind, device)?.updatedAt
      return new Response(data as BodyInit, {
        headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', ...(savedAt ? { 'x-tms-saved-at': String(savedAt) } : {}) },
      })
    },

    // The save states of a game file, per device: { devices: [{ id, name, kind, current, slots: [{ slot: 1…8,
    // updatedAt, device, emulator, picture, empty }] }] }. ?device=: the asking device, listed first and
    // always (its 8 slots are where Save state saves).
    async states(context) {
      let { fileId } = context.params
      let user = await saveUser(context)
      if (!user) return Response.json({ devices: [] }, { headers: { 'cache-control': 'no-store' } })
      let current = context.url.searchParams.get('device')
      let known = new Map((await listDevices(context.db)).map((device) => [device.id, device]))
      let found = listStates(user.id, fileId)
      if (isDeviceId(current) && !found.some((device) => device.deviceId === current)) {
        found.unshift({ deviceId: current, slots: STATE_KINDS.map((kind) => ({ kind, info: null })) })
      }
      let list = found
        .map(({ deviceId, slots }) => ({
          id: deviceId,
          name: known.get(deviceId)?.name ?? 'A device TMS no longer knows',
          kind: known.get(deviceId)?.kind ?? null,
          current: deviceId === current,
          newest: Math.max(0, ...slots.map((slot) => slot.info?.updatedAt ?? 0)),
          slots: slots.map(({ kind, info }) => ({
            slot: Number(kind.slice('state-'.length)),
            updatedAt: info?.updatedAt ?? null,
            device: info?.device ?? null,
            emulator: info?.emulator ?? null,
            picture: info?.picture ? `${routes.gamePages.pictureRead.href({ fileId, kind })}?device=${deviceId}&v=${info.updatedAt}` : null,
            empty: info === null,
          })),
        }))
        .sort((a, b) => Number(b.current) - Number(a.current) || b.newest - a.newest)
      return Response.json({ devices: list }, { headers: { 'cache-control': 'no-store' } })
    },

    async pictureRead(context) {
      let { fileId, kind } = context.params
      let user = await saveUser(context)
      if (!user || !isSaveKind(kind)) return new Response('Not found', { status: 404 })
      let data = readPicture(user.id, fileId, kind, context.url.searchParams.get('device'))
      if (!data) return new Response('Not found', { status: 404 })
      return new Response(data as BodyInit, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000' } })
    },

    async pictureWrite(context) {
      let { fileId, kind } = context.params
      let user = await saveUser(context)
      if (!user) return new Response('No user picked', { status: 400 })
      if (!isSaveKind(kind) || !isStateKind(kind)) return new Response('Not found', { status: 404 })
      let data = new Uint8Array(await context.request.arrayBuffer())
      if (data.length === 0 || data.length > MAX_PICTURE_BYTES) return new Response('Bad picture', { status: 400 })
      return writePicture(user.id, fileId, kind, context.url.searchParams.get('device'), data)
        ? new Response(null, { status: 204 })
        : new Response('No such state', { status: 404 })
    },

    async saveWrite(context) {
      let { fileId, kind } = context.params
      let user = await saveUser(context)
      if (!user) return new Response('No user picked', { status: 400 })
      if (!isSaveKind(kind)) return new Response('Not found', { status: 404 })
      if (!(await context.db.find(gameFiles, fileId))) return new Response('Not found', { status: 404 })
      let data = new Uint8Array(await context.request.arrayBuffer())
      if (data.length === 0 || data.length > MAX_SAVE_BYTES) return new Response('Bad save', { status: 400 })
      // ?file=: the disc played, when the save is a shared memory card kept under another disc.
      let played = context.url.searchParams.get('file')
      let playedFile = played && played !== fileId ? await context.db.find(gameFiles, played) : null
      // A state goes in the slot of the device saving it (?device=), which TMS then counts as seen.
      let deviceId = isStateKind(kind) ? context.url.searchParams.get('device') : null
      if (isStateKind(kind) && !isDeviceId(deviceId)) return new Response('Which device?', { status: 400 })
      if (deviceId) await deviceSeen(context.db, deviceId)
      writeSave(user.id, fileId, kind, data, {
        deviceId,
        device: context.request.headers.get('x-tms-device') ?? 'computer',
        playedFile: playedFile?.id,
        emulator: context.request.headers.get('x-tms-emulator') ?? undefined,
      })
      return new Response(null, { status: 204 })
    },
  },
})
