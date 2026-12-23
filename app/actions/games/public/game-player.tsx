import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { clientKind, deviceWord, errorText, tmsApp, tvView } from '../../../ui/public/client.ts'
import { thisDevice } from '../../../ui/public/device.tsx'

// Playing a game in TMS: EmulatorJS full screen, saves kept on the server
// (the game's own save every 15 s and on leaving; save states from the menu, 8 slots per device,
// every device's listed), and a pause menu (Escape or Back; on a controller Home,
// Select + Start or Start held; or the button in the corner) with Resume, Save state, Load state,
// the DS screen layout, the controllers, and Quit.
// EmulatorJS is a fixed version from its CDN; TMS doesn't change it, it only drives it.

const EMULATORJS = 'https://cdn.emulatorjs.org/4.2.3/data/'
const AUTOSAVE_MS = 15_000

interface Props {
  title: string
  core: string
  romUrl: string
  // The game file (the version) being played.
  fileId: string
  // Where the in-game save lives: Disc 1's file for a game on several discs, else fileId.
  saveId: string
  // The file's name, which EmulatorJS also names its save after.
  romName: string
  // Where saves go: GET reads, POST writes. Null without a user (saves stay in this browser).
  saveUrl: string | null
  // Save states (null without a user): their list (GET), and one state's address and its picture's,
  // with KIND in them ("state-1" … "state-8"); the page adds which device's (&device=).
  statesUrl: string | null
  stateUrl: string | null
  pictureUrl: string | null
  // From the game's page: a state to start from (a device's slot), or Load a state (open that list).
  startState: { deviceId: string; slot: number } | null
  startWith: 'load' | null
  backHref: string
  ds: boolean
  // Plays only on the TMS box (Switch games, in Eden): no browser emulator for it.
  boxOnly: boolean
  // No browser emulator: plays in the TMS apps only (PlayStation 2). Missing in older pages.
  appOnly?: boolean
  // The owner's Switch keys, for the box to copy.
  keyUrls: string[]
  // For the phone app's list of games kept on the phone (played away from home).
  gameId: string
  console: string
  coverUrl: string | null
}

// On the TMS box, its TV app plays games natively in RetroArch, on top of this page,
// which then moves the game's own save between TMS and the box, and shows the menu: when the game
// pauses (Home, Back, or this page asks), this page comes on top with the paused game's picture.
interface BoxGames {
  canPlay(core: string): Promise<boolean>
  play(options: {
    romUrl: string
    fileId: string
    saveId?: string
    core: string
    title: string
    save: string | null
    keyUrls?: string[]
    gameId?: string
    console?: string
    coverUrl?: string | null
    // Whether this page sends the game's saves on to TMS (not away from home, nor without a user).
    uploads?: boolean
    // A state to load as soon as the game runs (native fetches it): starting from one, from the
    // game's page.
    resumeUrl?: string | null
    // When TMS got the save (ms): a save made on the device away from home is sent only when it's newer,
    // else TMS's is played (the newest wins).
    saveSavedAt?: number | null
  }): Promise<number>
  stop(): Promise<void>
  menu(open: boolean): Promise<void>
  // 'save' and 'load': the old quick save, for apps without save states.
  command(name: 'save' | 'load' | 'quit'): Promise<void>
  // Save states (newer apps and boxes): this device's emulator for a console, a state of the
  // running game (picture: a data: URL, or null when the menu's picture will do), and loading one.
  // Native does the transfers itself (states can be many MB): stateSave posts the state to url (and
  // its picture to pictureUrl when it has one: pictureSent), stateLoad fetches and loads one. A
  // state may be gzipped; every loader checks.
  emulatorId?(core: string): Promise<string>
  stateSave?(where: { url: string | null; pictureUrl: string | null }): Promise<{ emulator?: string | null; picture?: string | null; pictureSent?: boolean }>
  stateLoad?(where: { url: string }): Promise<void>
}

// A save state slot, as /game-states lists it.
interface Slot {
  slot: number
  updatedAt: number | null
  device: string | null
  emulator: string | null
  picture: string | null
  empty: boolean
}

function slotKind(slot: number): string {
  return `state-${slot}`
}

// A device's slots, as /game-states lists them: this device's first.
interface DeviceSlots {
  id: string
  name: string
  kind: string | null
  current: boolean
  slots: Slot[]
}

function agoText(time: number): string {
  let minutes = Math.round((Date.now() - time) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  let hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  let days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

function placeText(device: string | null): string {
  return device === 'tv' ? 'on the TV' : device === 'phone' ? 'on the phone' : 'on a computer'
}

// "Made on the phone": where a state this device can't load was made, from its emulator id.
function madeOn(emulator: string): string {
  let [runtime, , snapshot, arch] = emulator.split(':')
  // PS2's states also name the processor (libretro:pcsx2:<snapshot>:<arch>): the x86 and ARM builds
  // can't load each other's.
  if (runtime === 'libretro' && arch) return arch === 'aarch64' ? 'on phones and ARM TV boxes (like the Pi)' : 'on computers and Intel or AMD TV boxes'
  // The TMS apps' shared emulators (libretro:<core>:<snapshot>): a state from another snapshot.
  if (runtime === 'libretro') return `with the emulators of ${snapshot ?? 'another version'}`
  return runtime === 'phone' ? 'on the phone' : runtime === 'box' ? 'on the TV box' : 'in a browser'
}

// A state as stored: gzipped by some devices (they check the first bytes when loading).
async function unpackState(data: Uint8Array): Promise<Uint8Array> {
  if (data[0] !== 0x1f || data[1] !== 0x8b) return data
  let stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function absolute(url: string): string {
  return new URL(url, window.location.href).href
}

// A picture of the moment, small enough for a slot: a JPEG about 320 pixels wide.
// A small JPEG of the game's canvas, drawn at once (see openMenu).
function smallPicture(source: HTMLCanvasElement | null): Promise<Blob | null> | null {
  if (!source || !source.width) return null
  let width = Math.min(320, source.width)
  let canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.max(1, Math.round((source.height / source.width) * width))
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.8))
}

async function shrinkPicture(source: Blob | string): Promise<Blob | null> {
  try {
    let url = typeof source === 'string' ? source : URL.createObjectURL(source)
    let image = new Image()
    image.src = url
    await image.decode()
    if (typeof source !== 'string') URL.revokeObjectURL(url)
    let width = Math.min(320, image.naturalWidth)
    let canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = Math.max(1, Math.round((image.naturalHeight / image.naturalWidth) * width))
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.8))
  } catch {
    return null
  }
}

interface BoxGameEvent {
  session: number
  type: 'save' | 'menu' | 'resumed' | 'closed' | 'error' | 'progress' | 'resume-failed' | 'note'
  // progress: how much of the game the box has copied so far, 0–100.
  percent?: number
  data?: string
  message?: string
  // menu: the paused game's picture (a data: URL) and whether there's a quick save on the box.
  image?: string | null
  hasQuickSave?: boolean
}

// The TV box's (tmsApp.box.games), or the phone app's (tmsApp.games: the same).
function boxGames(): BoxGames | null {
  let app = (window as { tmsApp?: { box?: { games?: BoxGames }; games?: BoxGames } }).tmsApp
  return app?.box?.games ?? app?.games ?? null
}

// Playing in the phone app (tmsApp.games) rather than on the TV box: only the wording differs.
function onPhone(): boolean {
  let kind = clientKind()
  return (kind === 'phone' || kind === 'tablet') && Boolean(tmsApp<{ games?: unknown }>()?.games)
}

// The desktop app (Windows, Linux): RetroArch plays in its own window.
function onComputer(): boolean {
  return clientKind() === 'computer'
}

function toBase64(buffer: ArrayBuffer): string {
  let bytes = new Uint8Array(buffer)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

function fromBase64(data: string): Uint8Array {
  let text = atob(data)
  let bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

// EmulatorJS's own objects (no types of its own).
interface GameManager {
  getSaveFile(save?: boolean): Uint8Array | null
  getSaveFilePath(): string
  loadSaveFiles(): void
  getState(): Uint8Array
  loadState(state: Uint8Array): void
  restart(): void
  setVariable(option: string, value: string): void
  FS: { writeFile(path: string, data: Uint8Array): void; mkdir(path: string): void }
}
interface Emulator {
  gameManager?: GameManager
  started?: boolean
  pause(): void
  play(): void
  on(event: string, handler: () => void): void
}
type EjsWindow = Window & Record<string, unknown> & { EJS_emulator?: Emulator }

const LAYOUTS = [
  { value: 'Top/Bottom', label: 'Stacked' },
  { value: 'Left/Right', label: 'Side by side' },
  { value: 'Hybrid Top', label: 'One big' },
]

// What a save says it was made on (x-tms-device): the app's kind; a browser by its screen.
function device(): string {
  let kind = clientKind()
  if (kind === 'box') return 'tv'
  if (kind !== 'browser') return kind
  if (tvView()) return 'tv'
  return matchMedia('(pointer: coarse)').matches ? 'phone' : 'computer'
}

function checksum(data: Uint8Array): string {
  let hash = 0
  for (let i = 0; i < data.length; i += 7) hash = (hash * 31 + data[i]) | 0
  return `${data.length}:${hash}`
}

function shortName(id: string): string {
  return id.replace(/\s*\(.*\)\s*$/, '').replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim() || 'Controller'
}

export const GamePlayer = clientEntry(import.meta.url, function GamePlayer(handle: Handle<Props>) {
  let menuOpen = false
  let started = false
  // Played by the box's RetroArch instead of EmulatorJS, and what to say about it.
  let native = false
  let nativeNote: string | null = null
  // While the box copies the game, or the phone downloads and unpacks it ("… this phone: 42%").
  let nativeProgress: number | null = null
  // On the phone: whether the game is on it already (then saying it will stay there is no news).
  let downloadedOnPhone = false
  // A box-only game where there's no box to play it.
  let noBox = false
  // The app's word about this device (its profile), e.g. "PS2 games are likely to be slow on this device".
  let deviceNote: string | null = null
  // Why it can't play here: a browser (appOnly games), or an app that can't (canPlay said no).
  let noBoxInApp = false
  let nativeBox: BoxGames | null = null
  let nativeImage: string | null = null
  let layout = 'Top/Bottom'
  let hasQuickSave = false
  // Save states: the slots (loaded when the menu opens), which list shows ('save' or 'load'), the
  // used slot a first press on Save asks about, and this device's emulator.
  let devicesSlots: DeviceSlots[] | null = null
  // This device's id (app/ui/public/device.tsx): its slots are where Save state saves.
  let me: string | null = null
  let slotsView: 'save' | 'load' | null = null
  let confirmKind: string | null = null
  let myEmulator: string | null = null
  let busy = false
  // The browser: the game's picture as the menu opened.
  let menuPicture: Promise<Blob | null> | null = null
  // Load a state, on the box or phone: the next menu opens on the list.
  let openLoadNext = false
  let toast: string | null = null
  let toastTimer: ReturnType<typeof setTimeout> | null = null
  let players: { id: string; index: number; connected: boolean }[] = []
  let lastUploaded = ''
  // Saving waits until the server's save is in the emulator (or known not to exist), so a fresh
  // start can never overwrite progress made on another device.
  let saveLoaded = false
  let root: HTMLElement | null = null

  let win = () => window as unknown as EjsWindow
  let manager = () => win().EJS_emulator?.gameManager ?? null

  function say(text: string) {
    toast = text
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toast = null
      handle.update()
    }, 2500)
    handle.update()
  }

  // --- Saves ---

  async function uploadSave(keepalive = false): Promise<boolean> {
    let { saveUrl } = handle.props
    let gm = manager()
    if (!saveUrl || !gm || !started || !saveLoaded) return false
    let data: Uint8Array | null = null
    try {
      data = gm.getSaveFile()
    } catch {
      return false
    }
    if (!data || data.length === 0) return false
    let sum = checksum(data)
    if (sum === lastUploaded) return true
    let response = await fetch(saveUrl, {
      method: 'POST',
      body: new Blob([data as BlobPart]),
      headers: { 'x-tms-device': device() },
      keepalive: keepalive && data.length < 60_000,
    }).catch(() => null)
    if (response?.ok) lastUploaded = sum
    return Boolean(response?.ok)
  }

  // The server's save goes into the emulator before playing, then the game starts over to read it.
  async function loadServerSave() {
    let { saveUrl } = handle.props
    let gm = manager()
    if (!saveUrl || !gm) return
    let response = await fetch(saveUrl).catch(() => null)
    // No save yet: playing starts one. Unreachable: nothing is saved this time, to be safe.
    if (response?.status === 404) saveLoaded = true
    if (!response?.ok) return
    let data = new Uint8Array(await response.arrayBuffer())
    let file = gm.getSaveFilePath()
    let dir = ''
    for (let part of file.split('/').slice(1, -1)) {
      dir += `/${part}`
      try {
        gm.FS.mkdir(dir)
      } catch {}
    }
    gm.FS.writeFile(file, data)
    gm.loadSaveFiles()
    gm.restart()
    lastUploaded = checksum(data)
    saveLoaded = true
  }

  // --- Save states: 8 slots per device, kept on TMS ---

  // Whether this device does save states: the browser always; the box and the phone app when they
  // have stateSave (older apps only have the quick save on the device).
  function statesHere(): boolean {
    if (handle.props.boxOnly || !handle.props.statesUrl) return false
    me ??= thisDevice()?.id ?? null
    if (!me) return false
    return native ? typeof nativeBox?.stateSave === 'function' : true
  }

  // A state's address on TMS: this device's slot, or another device's (loading only).
  function stateHref(kind: string, deviceId = me!): string {
    return `${handle.props.stateUrl!.replace('KIND', kind)}&device=${encodeURIComponent(deviceId)}`
  }

  async function emulatorHere(): Promise<string | null> {
    if (myEmulator) return myEmulator
    let { core } = handle.props
    myEmulator = native ? ((await nativeBox?.emulatorId?.(core).catch(() => null)) ?? null) : `browser:${core}`
    return myEmulator
  }

  async function loadSlots() {
    let { statesUrl } = handle.props
    if (!statesUrl) return
    await emulatorHere()
    let response = await fetch(`${statesUrl}?device=${encodeURIComponent(me ?? '')}`).catch(() => null)
    if (response?.ok) devicesSlots = ((await response.json()) as { devices: DeviceSlots[] }).devices
    handle.update()
  }

  // A state this device can load: one made by the same emulator (older ones without a tag are tried).
  function loadable(slot: Slot): boolean {
    return !slot.empty && (!slot.emulator || !myEmulator || slot.emulator === myEmulator)
  }

  function pictureHref(kind: string): string {
    return `${handle.props.pictureUrl!.replace('KIND', kind)}&device=${encodeURIComponent(me!)}`
  }

  async function uploadPicture(kind: string, picture: Blob | null) {
    if (picture) await fetch(pictureHref(kind), { method: 'POST', body: picture }).catch(() => null)
  }

  async function saveState(kind: string): Promise<boolean> {
    if (native) {
      let saved = await nativeBox!.stateSave!({ url: absolute(stateHref(kind)), pictureUrl: absolute(pictureHref(kind)) })
      let picture = saved.picture ?? nativeImage
      if (!saved.pictureSent && picture) await uploadPicture(kind, await shrinkPicture(picture))
      return true
    }
    let gm = manager()
    if (!gm) throw new Error('The game isn’t running')
    let data = gm.getState()
    // The picture taken as the menu opened (see openMenu).
    let shot = menuPicture
    let emulator = await emulatorHere()
    let response = await fetch(stateHref(kind), {
      method: 'POST',
      body: new Blob([data as BlobPart]),
      headers: { 'x-tms-device': device(), ...(emulator ? { 'x-tms-emulator': emulator } : {}) },
    }).catch(() => null)
    if (!response?.ok) return false
    let picture = shot ? await shot : null
    if (picture) await uploadPicture(kind, picture)
    return true
  }

  async function loadState(kind: string, deviceId = me!): Promise<boolean> {
    // PS2 on an ARM TV box or computer (the Pi): loading a state crashes RetroArch there (a bug in
    // the emulator's ARM build), so the app refuses; said here before it's tried.
    if (native && handle.props.console === 'ps2' && !onPhone() && (await emulatorHere())?.endsWith(':aarch64')) {
      throw new Error("PS2 states don't load on this device yet. They do on phones, which have the same kind of processor.")
    }
    if (native) {
      await nativeBox!.stateLoad!({ url: absolute(stateHref(kind, deviceId)) })
      return true
    }
    let response = await fetch(stateHref(kind, deviceId)).catch(() => null)
    if (!response?.ok) return false
    manager()?.loadState(await unpackState(new Uint8Array(await response.arrayBuffer())))
    return true
  }

  function showSlots(view: 'save' | 'load') {
    slotsView = view
    confirmKind = null
    handle.update()
    void loadSlots().then(() => setTimeout(() => root?.querySelector<HTMLElement>('.gp-slots button:not([disabled])')?.focus(), 0))
  }

  function backToMenu() {
    slotsView = null
    confirmKind = null
    handle.update()
    setTimeout(() => root?.querySelector<HTMLElement>('.gp-menu button')?.focus(), 0)
  }

  async function pickSlot(slot: Slot, deviceId: string) {
    if (busy) return
    let kind = slotKind(slot.slot)
    if (slotsView === 'save') {
      // A used slot asks first: a second press replaces it.
      if (!slot.empty && confirmKind !== kind) {
        confirmKind = kind
        handle.update()
        return
      }
      busy = true
      say('Saving…')
      try {
        let ok = await saveState(kind)
        say(ok ? `Saved in slot ${slot.slot}` : "Couldn't save. Is the server reachable?")
        if (ok) {
          slotsView = null
          closeMenu()
        }
      } catch (error) {
        say(errorText(error))
      }
      busy = false
      return
    }
    busy = true
    try {
      let ok = await loadState(kind, deviceId)
      if (ok) {
        slotsView = null
        closeMenu()
        say(`Slot ${slot.slot} loaded`)
      } else say("Couldn't load it. Is the server reachable?")
    } catch (error) {
      say(errorText(error))
    }
    busy = false
  }

  // The old quick save, on the device: for apps without save states.
  async function quickSave() {
    try {
      await nativeBox!.command('save')
      hasQuickSave = true
      closeMenu()
      say('Quick save done')
    } catch (error) {
      say(errorText(error))
    }
  }

  async function quickLoad() {
    try {
      await nativeBox!.command('load')
      closeMenu()
      say('Quick save loaded')
    } catch (error) {
      say(errorText(error))
    }
  }

  async function quit() {
    if (nativeBox) {
      say('Saving…')
      // RetroArch writes the save and closes; the page leaves on 'closed'.
      await nativeBox.command('quit').catch(() => nativeBox?.stop())
      return
    }
    say('Saving…')
    await uploadSave()
    window.location.href = handle.props.backHref
  }

  // --- The menu ---

  function openMenu() {
    // On the box the game pauses first; the menu shows when the box says so ('menu').
    if (nativeBox) {
      if (!menuOpen) void nativeBox.menu(true).catch(() => {})
      return
    }
    if (menuOpen || !started) return
    menuOpen = true
    // The game's picture for a save state: taken during a frame (the browser blanks the game's canvas
    // between frames, so a picture taken any other time is black), then the game pauses.
    requestAnimationFrame(() => {
      menuPicture = smallPicture((win().EJS_emulator as { canvas?: HTMLCanvasElement } | undefined)?.canvas ?? null)
      win().EJS_emulator?.pause()
    })
    handle.update()
    setTimeout(() => root?.querySelector<HTMLElement>('.gp-menu button')?.focus(), 0)
  }

  function closeMenu() {
    if (!menuOpen) return
    menuOpen = false
    slotsView = null
    confirmKind = null
    if (nativeBox) {
      void nativeBox.menu(false).catch(() => {})
      handle.update()
      return
    }
    win().EJS_emulator?.play()
    handle.update()
  }

  function setLayout(value: string) {
    layout = value
    manager()?.setVariable('melonds_screen_layout', value)
    handle.update()
  }

  function moveFocus(step: number) {
    let buttons = [...(root?.querySelectorAll<HTMLElement>('.gp-menu button:not([disabled])') ?? [])]
    let at = buttons.indexOf(document.activeElement as HTMLElement)
    buttons[(at + step + buttons.length) % buttons.length]?.focus()
  }

  // --- Controllers: "press a button to join" ---
  // Player 1 is the first controller a button is pressed on, player 2 the next. EmulatorJS sees only
  // the joined ones, numbered from 0 (it crashes on gaps in the browser's numbering).

  // stickIsDpad: the console has no analog stick (all but the N64), so the left stick works the D-pad;
  // EmulatorJS would send it to an analog stick the game ignores.
  function setUpControllers(stickIsDpad: boolean) {
    let real = navigator.getGamepads.bind(navigator)
    let pressed = (pad: Gamepad) => pad.buttons.some((button) => button.pressed || button.value > 0.5)
    let refresh = () => {
      let pads = [...real()].filter((pad): pad is Gamepad => pad !== null)
      for (let player of players) {
        let pad =
          pads.find((p) => p.index === player.index && p.id === player.id) ??
          pads.find((p) => p.id === player.id && !players.some((other) => other !== player && other.index === p.index))
        player.connected = Boolean(pad)
        if (pad) player.index = pad.index
      }
      for (let pad of pads) {
        if (!players.some((player) => player.index === pad.index && player.connected) && pressed(pad)) {
          players.push({ id: pad.id, index: pad.index, connected: true })
          say(`Player ${players.length}: ${shortName(pad.id)}`)
        }
      }
      return pads
    }
    navigator.getGamepads = () => {
      let pads = refresh()
      // EmulatorJS ignores a controller that appears before its controller settings exist, and never
      // looks at it again (an early press, like the A that started the game, joins it too soon).
      if (!(win().EJS_emulator as { gamepadLabels?: unknown[] } | undefined)?.gamepadLabels?.length) return []
      return players
        .filter((player) => player.connected)
        .map((player, index) => {
          let pad = pads.find((p) => p.index === player.index)!
          let axes = pad.axes
          let buttons = pad.buttons
          if (stickIsDpad) {
            let [x = 0, y = 0] = axes
            let stick = [y < -0.5, y > 0.5, x < -0.5, x > 0.5]
            buttons = pad.buttons.map((button, i) =>
              i >= 12 && i <= 15 && stick[i - 12] && !button.pressed ? ({ pressed: true, touched: true, value: 1 } as GamepadButton) : button,
            )
            axes = [0, 0, ...axes.slice(2)]
          }
          return { id: pad.id, index, connected: true, mapping: pad.mapping, timestamp: pad.timestamp, axes, buttons } as unknown as Gamepad
        })
    }
    watchPads(refresh, true)
  }

  // The menu opens with Home (Xbox, PlayStation and Nintendo controllers' middle button), Select + Start,
  // or Start held for a second (for controllers without Select or Home, like the N64's); in the menu: up
  // and down move, A presses, B closes. On the box RetroArch takes Home itself (home: false).
  function watchPads(read: () => Gamepad[], home: boolean) {
    const START_HOLD = 1000
    let startSince = new Map<number, number>()
    let held = new Set<string>()
    let edge = (key: string, down: boolean) => {
      let was = held.has(key)
      if (down) held.add(key)
      else held.delete(key)
      return down && !was
    }
    let poll = () => {
      for (let pad of read()) {
        let b = (i: number) => Boolean(pad.buttons[i]?.pressed)
        let now = performance.now()
        if (!b(9)) startSince.delete(pad.index)
        else if (!startSince.has(pad.index)) startSince.set(pad.index, now)
        let startHeld = b(9) && now - (startSince.get(pad.index) ?? now) >= START_HOLD
        if (edge(`${pad.index}:menu`, (b(8) && b(9)) || (home && b(16)))) {
          if (menuOpen) closeMenu()
          else openMenu()
        } else if (edge(`${pad.index}:start-held`, startHeld)) {
          if (!menuOpen) openMenu()
        } else if (menuOpen) {
          // The slots are a grid of 3: up and down move a row, left and right one.
          let row = slotsView ? (matchMedia('(max-width: 760px)').matches ? 2 : 3) : 1
          if (edge(`${pad.index}:up`, b(12) || (pad.axes[1] ?? 0) < -0.6)) moveFocus(-row)
          if (edge(`${pad.index}:down`, b(13) || (pad.axes[1] ?? 0) > 0.6)) moveFocus(row)
          if (slotsView && edge(`${pad.index}:left`, b(14) || (pad.axes[0] ?? 0) < -0.6)) moveFocus(-1)
          if (slotsView && edge(`${pad.index}:right`, b(15) || (pad.axes[0] ?? 0) > 0.6)) moveFocus(1)
          if (edge(`${pad.index}:a`, b(0))) (document.activeElement as HTMLElement | null)?.click()
          if (edge(`${pad.index}:b`, b(1))) {
            if (slotsView) backToMenu()
            else closeMenu()
          }
        }
      }
      requestAnimationFrame(poll)
    }
    requestAnimationFrame(poll)
  }

  // --- Starting ---

  function attach(node: HTMLElement, signal: AbortSignal) {
    root = node
    // Its own layout replaces the element, which brings it here again: started already.
    if (native) return
    // The TV view draws pages bigger; the game draws itself at the screen's size.
    document.body.style.zoom = '1'
    let box = boxGames()
    if (box) void playNatively(box, signal)
    else if (handle.props.boxOnly || handle.props.appOnly) showNoBox()
    else startBrowser(signal)
  }

  // On the box: RetroArch plays it. The game's own save is fetched here (as the user) and handed to
  // the box; what the box saves comes back here and goes to TMS. Quick saves stay on the box.
  async function playNatively(box: BoxGames, signal: AbortSignal) {
    let { core, romUrl, fileId, title, saveUrl } = handle.props
    let phoneList = (box as { list?: () => Promise<{ fileId: string; status: string }[]> }).list
    if (onPhone() && phoneList) {
      void phoneList
        .call(box)
        .then((games) => {
          downloadedOnPhone = games.some((game) => game.fileId === fileId && game.status === 'ready')
          handle.update()
        })
        .catch(() => {})
    }
    if (!(await box.canPlay(core).catch(() => false))) {
      noBoxInApp = true
      if (handle.props.boxOnly || handle.props.appOnly) showNoBox()
      else startBrowser(signal)
      return
    }
    native = true
    nativeBox = box
    document.title = `${title} - TMS`
    handle.update()
    let save: string | null = null
    let saveSavedAt: number | null = null
    // Saves go back only when the server's save was read (or there's none yet), so a fresh start
    // can't overwrite progress made on another device.
    let canUpload = false
    if (saveUrl) {
      let response = await fetch(saveUrl).catch(() => null)
      if (response?.ok) {
        save = toBase64(await response.arrayBuffer())
        saveSavedAt = Number(response.headers.get('x-tms-saved-at')) || null
        canUpload = true
      } else if (response?.status === 404) {
        canUpload = true
      } else {
        nativeNote = "Couldn't get your save from TMS, so this time nothing is saved to it."
      }
    }
    let session: number | null = null
    let leaveGame = () => {
      if (history.length > 1) history.back()
      else window.location.href = handle.props.backHref
    }
    window.addEventListener('tms-box-game', (event) => {
      let detail = (event as CustomEvent<BoxGameEvent>).detail
      // The device's word can come before play() has said which session it is.
      if (detail.type === 'note' && (session === null || detail.session === session)) {
        deviceNote = detail.message ?? null
        handle.update()
        return
      }
      if (session === null || detail.session !== session) return
      if (detail.type === 'save' && detail.data && saveUrl && canUpload) {
        void fetch(saveUrl, { method: 'POST', body: new Blob([fromBase64(detail.data) as BlobPart]), headers: { 'x-tms-device': device() } }).catch(() => {})
      } else if (detail.type === 'menu') {
        nativeImage = detail.image ?? null
        hasQuickSave = Boolean(detail.hasQuickSave)
        if (!menuOpen) {
          menuOpen = true
          handle.update()
          // Load a state from the game's page: the first menu opens on the list.
          if (openLoadNext && statesHere()) {
            openLoadNext = false
            showSlots('load')
          } else setTimeout(() => root?.querySelector<HTMLElement>('.gp-menu button')?.focus(), 0)
        }
      } else if (detail.type === 'resume-failed') {
        say(detail.message ?? "That state didn't load, so it starts from the game's save")
      } else if (detail.type === 'progress') {
        nativeProgress = detail.percent ?? null
        handle.update()
      } else if (detail.type === 'resumed') {
        menuOpen = false
        handle.update()
      } else if (detail.type === 'error') {
        nativeNote = detail.message ?? 'The game stopped.'
        handle.update()
      } else if (detail.type === 'closed') {
        // A last save may still be on its way: a moment before leaving.
        setTimeout(leaveGame, 600)
      }
    })
    window.addEventListener('pagehide', () => void box.stop().catch(() => {}))
    // The controller and keys reach this page while the game is on top too.
    watchPads(() => [...navigator.getGamepads()].filter((pad): pad is Gamepad => pad !== null), false)
    listenForKeys(signal)
    try {
      let keyUrls = handle.props.keyUrls.map((url) => new URL(url, window.location.href).href)
      let start = await startingState()
      let { gameId, console: consoleId, coverUrl } = handle.props
      session = await box.play({
        romUrl: new URL(romUrl, window.location.href).href,
        fileId,
        saveId: handle.props.saveId,
        core,
        title,
        save,
        keyUrls,
        gameId,
        console: consoleId,
        coverUrl: coverUrl ? new URL(coverUrl, window.location.href).href : null,
        uploads: canUpload,
        saveSavedAt,
        resumeUrl: start ? absolute(stateHref(slotKind(start.slot), start.deviceId)) : null,
      })
      if (handle.props.startWith === 'load') {
        openLoadNext = true
        say('Open the menu to pick a state')
      }
    } catch (error) {
      nativeNote = `${onPhone() || onComputer() ? "Couldn't start the game" : "The TV box couldn't start the game"}: ${errorText(error)}`
    }
    handle.update()
  }

  // A state picked on the game's page, when this device can load it (else it says where it can).
  async function startingState(): Promise<{ deviceId: string; slot: number } | null> {
    let { startState } = handle.props
    if (!startState || !statesHere()) return null
    await loadSlots()
    let slot = devicesSlots?.find((device) => device.id === startState.deviceId)?.slots.find((s) => s.slot === startState.slot)
    if (!slot || slot.empty) return null
    if (!loadable(slot)) {
      say(`That state only loads ${madeOn(slot.emulator!)}, so it starts from the game's save`)
      return null
    }
    return startState
  }

  // From the game's page: start from a state, or Load a state (the list opens).
  async function afterStart() {
    let { startWith } = handle.props
    if (startWith === 'load' && statesHere()) {
      openMenu()
      showSlots('load')
      return
    }
    let start = await startingState()
    if (!start) return
    // A moment for the restart that read the in-game save.
    await new Promise((resolve) => setTimeout(resolve, 800))
    let ok = await loadState(slotKind(start.slot), start.deviceId).catch(() => false)
    say(ok ? `Slot ${start.slot} loaded` : "That state didn't load, so it starts from the game's save")
  }

  function showNoBox() {
    noBox = true
    document.body.style.zoom = ''
    handle.update()
  }

  function startBrowser(signal: AbortSignal) {
    let { title, core, romUrl, romName, ds } = handle.props
    let tv = device() === 'tv'
    layout = tv ? 'Left/Right' : 'Top/Bottom'
    setUpControllers(core !== 'n64')

    let w = win()
    w.EJS_player = '#ejs-game'
    w.EJS_core = core
    w.EJS_gameName = romName.replace(/\.[a-z0-9]+$/i, '')
    w.EJS_gameUrl = romUrl
    w.EJS_pathtodata = EMULATORJS
    w.EJS_startOnLoaded = true
    w.EJS_color = '#f43e37'
    w.EJS_backgroundColor = '#000000'
    // TMS has its own menu; EmulatorJS's bar stays hidden.
    w.EJS_Buttons = Object.fromEntries(
      ['playPause', 'restart', 'mute', 'settings', 'fullscreen', 'saveState', 'loadState', 'screenRecord', 'gamepad', 'cheat', 'volume', 'saveSavFiles', 'loadSavFiles', 'quickSave', 'quickLoad', 'screenshot', 'cacheManager', 'exitEmulation', 'netplay', 'diskButton', 'contextMenu'].map((name) => [name, false]),
    )
    // DS: side by side on a TV, the right stick as the stylus there (no touch screen); stacked elsewhere.
    if (ds) w.EJS_defaultOptions = { melonds_screen_layout: layout, melonds_touch_mode: tv ? 'Joystick' : matchMedia('(pointer: coarse)').matches ? 'Touch' : 'Mouse' }
    w.EJS_onGameStart = () => {
      started = true
      handle.update()
      void loadServerSave().then(afterStart)
    }
    document.title = `${title} - TMS`
    let script = document.createElement('script')
    script.src = `${EMULATORJS}loader.js`
    document.body.append(script)

    let timer = setInterval(() => void uploadSave(), AUTOSAVE_MS)
    listenForKeys(signal)
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void uploadSave(true), { signal })
    window.addEventListener('pagehide', () => void uploadSave(true), { signal })
    signal.addEventListener('abort', () => clearInterval(timer))
  }

  // Escape or Back opens and closes the menu; the arrows move in it.
  function listenForKeys(signal: AbortSignal) {
    let onKey = (event: KeyboardEvent) => {
      // In TMS's apps a remote's Delete and Menu too, as they open it (pads.rs).
      let remote = native && menuOpen && (event.key === 'Backspace' || event.key === 'ContextMenu')
      if (event.key === 'Escape' || event.key === 'BrowserBack' || event.key === 'GoBack' || remote) {
        event.preventDefault()
        event.stopPropagation()
        if (slotsView) backToMenu()
        else if (menuOpen) closeMenu()
        else openMenu()
      } else if (menuOpen && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault()
        event.stopPropagation()
        let row = slotsView ? (matchMedia('(max-width: 760px)').matches ? 2 : 3) : 1
        moveFocus(event.key === 'ArrowUp' ? -row : row)
      } else if (menuOpen && slotsView && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault()
        event.stopPropagation()
        moveFocus(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    window.addEventListener('keydown', onKey, { capture: true, signal })
  }

  // The toast and the pause menu, the same for the browser's emulator and the box's RetroArch (no
  // screen layouts or controller list there: RetroArch shows DS screens side by side and takes any
  // controller).
  function toastAndMenu() {
    let { saveUrl, ds } = handle.props
    let canSave = Boolean(saveUrl) || native
    let states = statesHere()
    // Older phone apps: the quick save on the phone. Box-only games (Switch, in Eden) have neither.
    let quickSaves = !states && native && !handle.props.boxOnly
    let mine = devicesSlots?.find((device) => device.current) ?? null
    let used = mine ? mine.slots.filter((slot) => !slot.empty).length : null
    // Save state: this device's 8 slots. Load state: every device's states, this one's first.
    let shown = (devicesSlots ?? [])
      .filter((device) => slotsView === 'load' || device.current)
      .map((device) => ({ ...device, slots: device.current ? device.slots : device.slots.filter((slot) => !slot.empty) }))
      .filter((device) => device.slots.length > 0)
    return (
      <>
        {toast && (
          <p class="gp-toast" role="status">
            {toast}
          </p>
        )}
        {menuOpen && slotsView && (
          <div class="gp-menu-backdrop">
            <div class="gp-menu gp-slots-menu" role="dialog" aria-label={slotsView === 'save' ? 'Save state' : 'Load state'}>
              <span class="gp-eyebrow">{handle.props.title}</span>
              <h1>{slotsView === 'save' ? 'Save state' : 'Load state'}</h1>
              {devicesSlots === null ? (
                <p class="gp-note">Loading…</p>
              ) : (
                shown.map((device) => (
                  <section class="gp-slots-device" aria-label={device.name}>
                    {(slotsView === 'load' || !device.current) && (
                      <h2>
                        {device.current ? 'This device' : device.name}
                        {device.current && <span> · {device.name}</span>}
                      </h2>
                    )}
                    <div class="gp-slots">
                      {device.slots.map((slot) => {
                        let kind = slotKind(slot.slot)
                        let foreign = !slot.empty && !loadable(slot)
                        let disabled = slotsView === 'load' && (slot.empty || foreign)
                        // The browser and the TMS apps can't load each other's states:
                        // said plainly; between apps, where it was made.
                        let fromBrowser = slot.emulator?.startsWith('browser:') ?? false
                        let line = slot.empty
                          ? 'Empty'
                          : slotsView === 'load' && foreign
                            ? native && fromBrowser
                              ? 'Browser states stay in the browser'
                              : !native
                                ? 'Made in the TMS app'
                                : /^(phone|box):/.test(slot.emulator!)
                                  ? 'Made with an older emulator'
                                  : `Only loads ${madeOn(slot.emulator!)}`
                            : agoText(slot.updatedAt!)
                        return (
                          <button
                            type="button"
                            class={confirmKind === kind && device.current ? 'gp-slot gp-slot-confirm' : slot.empty ? 'gp-slot gp-slot-empty' : 'gp-slot'}
                            disabled={disabled}
                            mix={on('click', () => void pickSlot(slot, device.id))}
                          >
                            {slot.picture ? <img src={slot.picture} alt="" /> : <span class="gp-slot-picture" />}
                            <span class="gp-slot-text">
                              <strong>Slot {slot.slot}</strong>
                              <span>{confirmKind === kind && device.current ? 'Press again to replace it' : line}</span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </section>
                ))
              )}
              <button type="button" mix={on('click', backToMenu)}>
                Back
              </button>
              <p class="gp-note">
                {slotsView === 'save'
                  ? 'Saved on TMS, in this device’s slots. Your other devices see them too.'
                  : native
                    ? 'Every device’s states are on TMS. States made in a browser only load in a browser.'
                    : 'Browser games can’t load save states from the TMS apps (phone, TV box), nor the other way round. In-game saves work everywhere.'}
              </p>
            </div>
          </div>
        )}
        {menuOpen && !slotsView && (
          <div class="gp-menu-backdrop">
            <div class="gp-menu" role="dialog" aria-label="Paused">
              <span class="gp-eyebrow">Paused</span>
              <h1>{handle.props.title}</h1>
              <button type="button" class="gp-primary" mix={on('click', closeMenu)}>
                Resume
              </button>
              {states && (
                <button type="button" mix={on('click', () => showSlots('save'))}>
                  Save state
                  {used !== null && <span class="gp-aside">{used} of 8 used</span>}
                </button>
              )}
              {states && (
                <button type="button" mix={on('click', () => showSlots('load'))}>
                  Load state
                </button>
              )}
              {quickSaves && (
                <button type="button" disabled={!canSave} mix={on('click', () => void quickSave())}>
                  Quick save
                </button>
              )}
              {quickSaves && (
                <button type="button" disabled={!canSave || !hasQuickSave} mix={on('click', () => void quickLoad())}>
                  Load the quick save
                </button>
              )}
              {!canSave && <p class="gp-note">No user picked: saves stay in this browser.</p>}
              {ds && !native && (
                <div class="gp-group" role="group" aria-label="Screens">
                  <span class="gp-label">Screens</span>
                  <div class="gp-segmented">
                    {LAYOUTS.map((option) => (
                      <button type="button" aria-pressed={layout === option.value ? 'true' : 'false'} mix={on('click', () => setLayout(option.value))}>
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {!native && (
                <div class="gp-group">
                  <span class="gp-label">Controllers</span>
                  {players.length === 0 ? (
                    <p class="gp-note">Press a button on a controller to join.</p>
                  ) : (
                    players.map((player, i) => (
                      <p class="gp-player">
                        <span class="gp-number">{i + 1}</span>
                        {shortName(player.id)}
                        {!player.connected && ' (disconnected)'}
                      </p>
                    ))
                  )}
                </div>
              )}
              <button type="button" mix={on('click', () => void quit())}>
                Quit
              </button>
              <p class="gp-note">
                {native && onPhone()
                  ? "Menu: the phone's Back; on a controller Select + Start, or hold Start."
                  : native && onComputer()
                    ? 'Menu: Escape in the game, or on a controller Home.'
                    : native
                    ? 'Menu: Back on the remote; on a controller Home, Select + Start, or hold Start.'
                    : 'Menu: Escape or Back; on a controller Home, Select + Start, or hold Start.'}
              </p>
            </div>
          </div>
        )}
      </>
    )
  }

  return () => {
    if (noBox) {
      return (
        <div class="game-player gp-native">
          <div class="gp-native-card">
            <strong>{handle.props.title}</strong>
            <span class="gp-note">
              {handle.props.boxOnly
                ? 'This game plays on the TMS box only: open it there.'
                : noBoxInApp
                  ? `This ${deviceWord()} can't play it yet. Update the TMS app, or play it on another device.`
                  : 'This game plays in the TMS app (on a phone, a computer or the TV box), not in a browser.'}
            </span>
            <a class="button" href={handle.props.backHref}>
              Back to the game
            </a>
          </div>
        </div>
      )
    }
    if (native) {
      return (
        <div class={menuOpen && nativeImage ? 'game-player gp-native gp-paused' : 'game-player gp-native'} mix={ref(attach)}>
          {menuOpen && nativeImage && <img class="gp-native-picture" src={nativeImage} alt="" />}
          {!menuOpen && (
            <div class="gp-native-card">
              <strong>{handle.props.title}</strong>
              {nativeNote ? (
                <p class="gp-note">{nativeNote}</p>
              ) : nativeProgress !== null && nativeProgress < 100 ? (
                <span class="gp-note">
                  {onPhone() ? 'Getting the game ready on this phone' : onComputer() ? 'Getting the game ready on this computer' : 'Copying the game to the TV box'}: {nativeProgress}%
                  {onPhone() && !downloadedOnPhone && <span class="muted"> It stays on the phone until you remove it (Downloads › Games), so it starts right away next time.</span>}
                </span>
              ) : (
                <span class="gp-note">
                  {onPhone()
                    ? "Playing. The phone's Back, or Select + Start or holding Start on a controller, for the menu."
                    : onComputer()
                      ? 'Playing in its own window. Escape in the game, or Home on a controller, for the menu.'
                      : 'Playing on the TV. Home, Select + Start or hold Start for the menu.'}
                </span>
              )}
              {deviceNote && !nativeNote && <span class="gp-note muted">{deviceNote}</span>}
              <button
                type="button"
                mix={on('click', () => {
                  if (history.length > 1) history.back()
                  else window.location.href = handle.props.backHref
                })}
              >
                Back to the game
              </button>
            </div>
          )}
          {toastAndMenu()}
        </div>
      )
    }
    return (
      <div class="game-player" mix={ref(attach)}>
        <div id="ejs-game" />
        <button type="button" class="gp-corner" aria-label="Menu" mix={on('click', openMenu)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none" />
          </svg>
        </button>
        {toastAndMenu()}
      </div>
    )
  }
})
