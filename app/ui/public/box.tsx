import { clientEntry, on, ref } from 'remix/component'
import type { Handle } from 'remix/component'

import { errorText } from './client.ts'
import { Icon } from './icons.tsx'

// The TMS box's own settings: only on the box, whose TV app gives the pages
// `window.tmsApp.box`. The picture size sent to the TV, Wi-Fi (pick a network, its password, disconnect, forget), and
// Bluetooth: search, pair, connect, disconnect, forget.

interface BluetoothDevice {
  address: string
  // Missing for devices that don't send a name (shown only once paired).
  name: string | null
  alias: string | null
  // BlueZ's kind of device: input-gaming, audio-headset, input-keyboard…
  icon: string | null
  paired: boolean
  connected: boolean
  rssi: number | null
}

interface BluetoothState {
  powered: boolean
  discovering: boolean
  devices: BluetoothDevice[]
}

interface BoxBluetooth {
  state(): Promise<BluetoothState>
  power(on: boolean): Promise<void>
  scan(on: boolean): Promise<void>
  pair(address: string): Promise<void>
  connect(address: string): Promise<void>
  disconnect(address: string): Promise<void>
  forget(address: string): Promise<void>
}

interface ScreenState {
  // The TV's name (from the TV), or its port.
  screen: string | null
  // The box's own screen: no choice.
  internal: boolean
  // 16:9 sizes from 720p up that the TV accepts, smallest first: { size: '1920x1080', label: '1080p' }.
  options: { size: string; label: string }[]
  // What's being sent now, or null for the screen's own size.
  current: string | null
  default: string | null
}

interface BoxScreen {
  state(): Promise<ScreenState>
  // Saves the size and restarts the TV app.
  choose(size: string): Promise<void>
}

interface WifiNetwork {
  ssid: string
  // 0–100.
  signal: number
  secure: boolean
  // Connected before: no password needed.
  saved: boolean
  active: boolean
}

interface WifiState {
  enabled: boolean
  connected: string | null
  address: string | null
  // A network cable is plugged in and working too.
  cable: boolean
  networks: WifiNetwork[]
}

interface BoxWifi {
  state(): Promise<WifiState>
  scan(): Promise<void>
  connect(ssid: string, password?: string): Promise<void>
  disconnect(): Promise<void>
  forget(ssid: string): Promise<void>
}

interface BoxPower {
  off(): Promise<void>
  restart(): Promise<void>
}

interface Box {
  power?: BoxPower
  wifi?: BoxWifi
  bluetooth?: BoxBluetooth
  screen?: BoxScreen
}

function box(): Box | null {
  return typeof window === 'undefined' ? null : ((window as { tmsApp?: { box?: Box } }).tmsApp?.box ?? null)
}

// The desktop app's own settings: whatever tmsApp.settings.list() gives, shown as
// choices, so a new setting needs no change here.
interface AppSetting {
  key: string
  label: string
  description?: string
  value: string
  options: { value: string; label: string }[]
}

interface AppSettings {
  list(): Promise<AppSetting[]>
  set(key: string, value: string): Promise<AppSetting[]>
}

function appSettings(): AppSettings | null {
  if (typeof window === 'undefined') return null
  let settings = (window as { tmsApp?: { settings?: AppSettings } }).tmsApp?.settings
  return typeof settings?.list === 'function' ? settings : null
}

// "This box" on the TV box, "This computer" in the desktop app.
function pageName(): string {
  return !box() && appSettings() ? 'This computer' : 'This box'
}

export const DevicePageTitle = clientEntry(import.meta.url, function DevicePageTitle(handle: Handle) {
  let name = 'This box'
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      if (pageName() !== name) {
        name = pageName()
        document.title = `${name} - TMS`
        handle.update()
      }
    }, 0)
  }
  return () => <h1>{name}</h1>
})

export const AppSettingsPanel = clientEntry(import.meta.url, function AppSettingsPanel(handle: Handle) {
  let list: AppSetting[] = []
  let failed: string | null = null
  let saving: string | null = null

  async function load() {
    let settings = appSettings()
    if (!settings) return
    try {
      list = await settings.list()
      failed = null
    } catch (error) {
      failed = errorText(error)
    }
    handle.update()
  }

  async function choose(key: string, value: string) {
    let settings = appSettings()
    if (!settings) return
    saving = key
    handle.update()
    try {
      list = await settings.set(key, value)
      failed = null
    } catch (error) {
      failed = errorText(error)
    }
    saving = null
    handle.update()
  }

  if (typeof window !== 'undefined') setTimeout(() => void load(), 0)

  return () => {
    if (list.length === 0 && !failed) return null
    return (
      <>
        {failed && <p class="error">{failed}</p>}
        {list.map((setting) => (
          <section class="box-section" key={setting.key}>
            <h2>{setting.label}</h2>
            {setting.description && <p class="muted">{setting.description}</p>}
            <div class="choice-row" role="radiogroup" aria-label={setting.label}>
              {setting.options.map((option) => {
                let current = option.value === setting.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={current ? 'true' : 'false'}
                    class={current ? 'primary' : undefined}
                    disabled={saving === setting.key}
                    mix={on('click', () => {
                      if (!current) void choose(setting.key, option.value)
                    })}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </>
    )
  }
})

// Which TMS the box shows, and switching to another (the app's own server list, which finds
// servers on the network or takes an address). The box finds its server itself, like the phone and
// computer.
export const BoxServerPanel = clientEntry(import.meta.url, function BoxServerPanel(handle: Handle) {
  let name: string | null = null
  let choose: string | null = null

  if (typeof window !== 'undefined') {
    setTimeout(async () => {
      choose = box() ? ((window as { tmsApp?: { chooseServer?: string } }).tmsApp?.chooseServer ?? null) : null
      if (!choose) return
      let info = (await fetch('/api/server', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => null)) as { name?: string } | null
      name = info?.name ?? location.host
      handle.update()
    }, 0)
  }

  return () =>
    name && choose ? (
      <section class="box-section">
        <h2>Server</h2>
        <p class="muted">
          This box shows <strong>{name}</strong> ({location.host}). It finds TMS on the network by itself; switch here to
          another server, or type its address.
        </p>
        <a href={choose} class="button">
          Switch server
        </a>
      </section>
    ) : null
})

// The picture size sent to the TV: 1080p unless chosen otherwise.
export const BoxScreenPanel = clientEntry(import.meta.url, function BoxScreenPanel(handle: Handle) {
  let state: ScreenState | null = null
  let failed: string | null = null
  let switching: string | null = null

  async function load() {
    let screen = box()?.screen
    if (!screen) return
    try {
      state = await screen.state()
      failed = null
    } catch (error) {
      failed = errorText(error)
    }
    handle.update()
  }

  async function choose(size: string) {
    let screen = box()?.screen
    if (!screen) return
    switching = size
    failed = null
    handle.update()
    try {
      await screen.choose(size)
    } catch (error) {
      switching = null
      failed = errorText(error)
      handle.update()
    }
  }

  return () => {
    if (!state && !failed) {
      if (typeof window !== 'undefined') setTimeout(() => void load(), 0)
      return null
    }
    return (
      <section class="box-section">
        <h2>Picture</h2>
        {failed && <p class="error">{failed}</p>}
        {state && !state.screen && <p class="muted">No screen connected.</p>}
        {state?.internal && <p class="muted">The box's own screen, at its own size.</p>}
        {state && state.screen && !state.internal && state.options.length > 0 && (
          <>
            <p class="muted">
              The size of the picture sent to {state.screen}. Bigger is sharper, but if games or the TV app get choppy, pick a
              smaller one.
            </p>
            {switching ? (
              <p>Switching to {state.options.find((o) => o.size === switching)?.label ?? switching}. The TV app restarts, back in a few seconds…</p>
            ) : (
              <div class="choice-row" role="radiogroup" aria-label="Picture size">
                {state.options.map((option) => {
                  let current = option.size === state!.current
                  return (
                    <button
                      key={option.size}
                      type="button"
                      role="radio"
                      aria-checked={current ? 'true' : 'false'}
                      class={current ? 'primary' : undefined}
                      mix={on('click', () => {
                        if (!current) void choose(option.size)
                      })}
                    >
                      {option.label}
                      {option.size === state!.default ? ' (recommended)' : ''}
                    </button>
                  )
                })}
              </div>
            )}
          </>
        )}
      </section>
    )
  }
})

// "This box" in the sidebar on the box; "This computer" in the desktop app (its own settings).
export const BoxLink = clientEntry(import.meta.url, function BoxLink(handle: Handle<{ href: string; active: boolean }>) {
  let shown = false
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      shown = box() !== null || appSettings() !== null
      if (shown) handle.update()
    }, 0)
  }
  return () =>
    shown ? (
      <a href={handle.props.href} class="side-link" aria-current={handle.props.active ? 'page' : undefined}>
        <Icon name={box() ? 'box' : 'computer'} />
        {pageName()}
      </a>
    ) : null
})

function kindLabel(icon: string | null): string {
  if (!icon) return 'Device'
  if (icon === 'input-gaming') return 'Controller'
  if (icon.startsWith('audio-')) return 'Headphones or speaker'
  if (icon === 'input-keyboard') return 'Keyboard'
  if (icon === 'input-mouse' || icon === 'input-tablet') return 'Mouse'
  if (icon.startsWith('phone')) return 'Phone'
  if (icon === 'computer') return 'Computer'
  if (icon === 'video-display') return 'Screen'
  return 'Device'
}

// --- Turn off / Restart (people will just pull the plug; this is the safe way) ---

export const BoxPowerPanel = clientEntry(import.meta.url, function BoxPowerPanel(handle: Handle) {
  let mounted = false
  let asking: 'off' | 'restart' | null = null
  let done: 'off' | 'restart' | null = null
  let problem: string | null = null

  async function go(kind: 'off' | 'restart') {
    let power = box()?.power
    if (!power) return
    try {
      await (kind === 'off' ? power.off() : power.restart())
      done = kind
    } catch (error) {
      problem = errorText(error, 'It didn’t work')
    }
    asking = null
    handle.update()
  }

  return () => {
    let power = typeof window === 'undefined' ? null : box()?.power
    if (!mounted)
      return (
        <div
          mix={ref(() => {
            mounted = true
            handle.update()
          })}
        />
      )
    if (!power) return null
    if (done) {
      return (
        <div class="power-done" role="status">
          <h2>{done === 'off' ? 'Turning off…' : 'Restarting…'}</h2>
          <p>
            {done === 'off'
              ? 'When the screen goes dark and the green light on the box stops blinking (about 20 seconds), it’s safe to unplug it. Plug it in again to start it.'
              : 'TMS is back in about a minute.'}
          </p>
        </div>
      )
    }
    return (
      <div>
        <h2>Power</h2>
        <p class="muted">Turn the box off here before unplugging it: pulling the plug while it's busy can damage its memory card.</p>
        {problem && <p class="error">{problem}</p>}
        {asking ? (
          <div class="form-card setting-card">
            <span class="row-main">
              <strong>{asking === 'off' ? 'Turn the box off?' : 'Restart the box?'}</strong>
              <span class="muted">Whatever is playing on it stops.</span>
            </span>
            <button type="button" class="primary" mix={on('click', () => void go(asking!))}>
              {asking === 'off' ? 'Turn off' : 'Restart'}
            </button>
            <button
              type="button"
              class="button quiet"
              mix={on('click', () => {
                asking = null
                handle.update()
              })}
            >
              Cancel
            </button>
          </div>
        ) : (
          <p class="actions">
            <button
              type="button"
              mix={on('click', () => {
                asking = 'off'
                handle.update()
              })}
            >
              Turn off
            </button>
            <button
              type="button"
              class="button quiet"
              mix={on('click', () => {
                asking = 'restart'
                handle.update()
              })}
            >
              Restart
            </button>
          </p>
        )}
      </div>
    )
  }
})

// --- Wi-Fi (a box usually has no network cable) ---

function bars(signal: number): string {
  return signal >= 70 ? 'Strong' : signal >= 45 ? 'Good' : signal >= 25 ? 'Weak' : 'Very weak'
}

export const BoxWifiPanel = clientEntry(import.meta.url, function BoxWifiPanel(handle: Handle) {
  let mounted = false
  let state: WifiState | null = null
  let failed: string | null = null
  // The network picked to connect to (asking its password), and what's happening.
  let picked: string | null = null
  let doing: string | null = null
  let problem: string | null = null
  let passwordBox: HTMLInputElement | null = null

  let api = () => box()?.wifi ?? null

  async function refresh() {
    let wifi = api()
    if (!wifi) return
    try {
      state = await wifi.state()
      failed = null
    } catch (error) {
      failed = errorText(error)
    }
    handle.update()
  }

  async function run(label: string, work: () => Promise<void>) {
    doing = label
    problem = null
    handle.update()
    try {
      await work()
      picked = null
    } catch (error) {
      problem = errorText(error, 'It didn’t work')
    }
    doing = null
    await refresh()
  }

  function pick(network: WifiNetwork) {
    if (network.active) return
    // Saved or open: straight away. Otherwise its password first.
    if (network.saved || !network.secure) {
      void run(`Connecting to ${network.ssid}…`, () => api()!.connect(network.ssid))
      return
    }
    picked = network.ssid
    problem = null
    handle.update()
    setTimeout(() => passwordBox?.focus(), 0)
  }

  function connectPicked() {
    let ssid = picked
    if (!ssid) return
    let password = passwordBox?.value ?? ''
    void run(`Connecting to ${ssid}…`, () => api()!.connect(ssid, password))
  }

  function attach(_node: HTMLElement, signal: AbortSignal) {
    mounted = true
    void api()?.scan().catch(() => {})
    void refresh()
    let timer = setInterval(() => void refresh(), 4000)
    // Networks come and go: look again now and then while the page is open.
    let rescan = setInterval(() => void api()?.scan().catch(() => {}), 20000)
    signal.addEventListener('abort', () => {
      clearInterval(timer)
      clearInterval(rescan)
    })
    handle.update()
  }

  return () => {
    let wifi = api()
    if (!mounted || !wifi) return <div mix={ref(attach)} />
    let networks = state?.networks ?? []
    return (
      <div mix={ref(attach)}>
        <h2>Wi-Fi</h2>
        {failed && <p class="error">{failed}</p>}
        {state && (
          <p class={state.connected ? 'notice' : 'muted'}>
            {state.connected ? (
              <>
                Connected to <strong>{state.connected}</strong>
                {state.address && ` · this box is at ${state.address}`}
                {state.cable && ' · a network cable is plugged in too'}
              </>
            ) : state.cable ? (
              'Not on Wi-Fi: using the network cable.'
            ) : (
              'Not connected. Pick your network below.'
            )}
          </p>
        )}
        {doing && <p class="muted">{doing}</p>}
        {problem && <p class="error">{problem}</p>}
        {picked && (
          <div class="form-card setting-card wifi-password">
            <label class="row-main">
              <strong>Password for {picked}</strong>
              <input
                type="password"
                autocomplete="off"
                mix={[
                  ref((node) => (passwordBox = node as HTMLInputElement)),
                  on('keydown', (event) => {
                    if (event.key === 'Enter') connectPicked()
                  }),
                ]}
              />
            </label>
            <button type="button" class="primary" disabled={Boolean(doing)} mix={on('click', () => connectPicked())}>
              Connect
            </button>
            <button
              type="button"
              class="button quiet"
              mix={on('click', () => {
                picked = null
                handle.update()
              })}
            >
              Cancel
            </button>
          </div>
        )}
        {state && networks.length === 0 && <p class="muted">{state.enabled ? 'Looking for networks…' : 'Wi-Fi is off.'}</p>}
        {networks.length > 0 && (
          <ul class="rows">
            {networks.map((network) => (
              <li key={network.ssid} class="row">
                <span class="row-main">
                  <strong>{network.ssid}</strong>
                  <span class="muted">
                    {network.active ? 'Connected' : network.saved ? 'Saved' : network.secure ? 'Needs a password' : 'Open'} · {bars(network.signal)}
                  </span>
                </span>
                <span class="row-side">
                  {network.active ? (
                    <button type="button" disabled={Boolean(doing)} mix={on('click', () => void run('Disconnecting…', () => wifi!.disconnect()))}>
                      Disconnect
                    </button>
                  ) : (
                    <button type="button" class={picked === network.ssid ? 'primary' : undefined} disabled={Boolean(doing)} mix={on('click', () => pick(network))}>
                      Connect
                    </button>
                  )}
                  {network.saved && !network.active && (
                    <button type="button" class="button quiet" disabled={Boolean(doing)} mix={on('click', () => void run(`Forgetting ${network.ssid}…`, () => wifi!.forget(network.ssid)))}>
                      Forget
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }
})

type Busy = 'pairing' | 'connecting' | 'disconnecting' | 'forgetting'

const BUSY_LABELS: Record<Busy, string> = {
  pairing: 'Pairing…',
  connecting: 'Connecting…',
  disconnecting: 'Disconnecting…',
  forgetting: 'Forgetting…',
}

export const BoxBluetoothPanel = clientEntry(import.meta.url, function BoxBluetoothPanel(handle: Handle) {
  let mounted = false
  let state: BluetoothState | null = null
  let failed: string | null = null
  let busy = new Map<string, Busy>()
  let errors = new Map<string, string>()
  let askForget: string | null = null
  // Searching was started on this page (stopped again when leaving it).
  let searching = false

  let api = () => box()?.bluetooth ?? null

  async function refresh() {
    let bluetooth = api()
    if (!bluetooth) return
    try {
      state = await bluetooth.state()
      failed = null
      if (searching && !state.discovering) searching = false
    } catch (error) {
      failed = errorText(error)
    }
    handle.update()
  }

  async function run(address: string, kind: Busy, work: () => Promise<void>) {
    busy.set(address, kind)
    errors.delete(address)
    handle.update()
    try {
      await work()
    } catch (error) {
      errors.set(address, errorText(error, 'It didn’t work'))
    }
    busy.delete(address)
    await refresh()
  }

  async function search(on: boolean) {
    let bluetooth = api()
    if (!bluetooth) return
    try {
      await bluetooth.scan(on)
      searching = on
    } catch (error) {
      failed = errorText(error)
    }
    await refresh()
  }

  function attach(_node: HTMLElement, signal: AbortSignal) {
    mounted = true
    void refresh()
    let timer = setInterval(() => void refresh(), 1500)
    signal.addEventListener('abort', () => {
      clearInterval(timer)
      if (searching) void api()?.scan(false)
    })
    handle.update()
  }

  function deviceName(device: BluetoothDevice): string {
    return device.name ?? device.alias ?? device.address
  }

  function status(device: BluetoothDevice): string {
    let doing = busy.get(device.address)
    if (doing) return BUSY_LABELS[doing]
    return `${kindLabel(device.icon)} · ${device.connected ? 'Connected' : 'Not connected'}`
  }

  return () => {
    let bluetooth = api()
    let devices = state?.devices ?? []
    let paired = devices.filter((device) => device.paired).sort((a, b) => Number(b.connected) - Number(a.connected) || deviceName(a).localeCompare(deviceName(b)))
    // Devices that don't send a name are left out: there's no telling what they are.
    let found = devices.filter((device) => !device.paired && device.name).sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999))

    return (
      <div mix={ref(attach)}>
        {!mounted ? null : !bluetooth ? (
          appSettings() ? null : <p class="muted">These settings are only in the TMS apps (the TV box and the desktop app).</p>
        ) : (
          <>
            <h2>Bluetooth</h2>
            {failed && <p class="error">{failed}</p>}
            {state && !state.powered ? (
              <div class="form-card setting-card">
                <span class="row-main">
                  <strong>Bluetooth is off</strong>
                </span>
                <button type="button" class="primary" mix={on('click', () => run('adapter', 'connecting', () => bluetooth!.power(true)))}>
                  Turn on
                </button>
              </div>
            ) : (
              <>
                <h3 class="box-heading">Paired devices</h3>
                {paired.length === 0 ? (
                  <p class="muted">Nothing paired yet.</p>
                ) : (
                  <ul class="rows">
                    {paired.map((device) => {
                      let doing = busy.has(device.address)
                      let error = errors.get(device.address)
                      return (
                        <li key={device.address} class="row">
                          <span class="row-main">
                            <strong>{deviceName(device)}</strong>
                            <span class="muted">{status(device)}</span>
                            {error && <span class="error">{error}</span>}
                          </span>
                          <span class="row-side">
                            {askForget === device.address ? (
                              <>
                                <span>Forget {deviceName(device)}? It has to be paired again to use it.</span>
                                <button
                                  type="button"
                                  class="primary"
                                  mix={on('click', () => {
                                    askForget = null
                                    void run(device.address, 'forgetting', () => bluetooth!.forget(device.address))
                                  })}
                                >
                                  Forget
                                </button>
                                <button
                                  type="button"
                                  class="button quiet"
                                  mix={on('click', () => {
                                    askForget = null
                                    handle.update()
                                  })}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                {device.connected ? (
                                  <button type="button" disabled={doing} mix={on('click', () => run(device.address, 'disconnecting', () => bluetooth!.disconnect(device.address)))}>
                                    Disconnect
                                  </button>
                                ) : (
                                  <button type="button" disabled={doing} mix={on('click', () => run(device.address, 'connecting', () => bluetooth!.connect(device.address)))}>
                                    Connect
                                  </button>
                                )}
                                <button
                                  type="button"
                                  class="button quiet"
                                  disabled={doing}
                                  mix={on('click', () => {
                                    askForget = device.address
                                    handle.update()
                                  })}
                                >
                                  Forget…
                                </button>
                              </>
                            )}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                )}

                <h3 class="box-heading">Add a device</h3>
                {searching || state?.discovering ? (
                  <div class="form-card setting-card">
                    <span class="row-main">
                      <strong>Searching…</strong>
                      <span class="muted">Put the device in pairing mode. On most controllers: hold the pairing button until the light flashes fast.</span>
                    </span>
                    <button type="button" mix={on('click', () => search(false))}>
                      Stop
                    </button>
                  </div>
                ) : (
                  <div class="form-card setting-card">
                    <span class="row-main">
                      <span class="muted">Controllers, headphones, speakers and remotes. Put the device in pairing mode, then search.</span>
                    </span>
                    <button type="button" class="primary" mix={on('click', () => search(true))}>
                      Search
                    </button>
                  </div>
                )}
                {found.length > 0 && (
                  <ul class="rows">
                    {found.map((device) => {
                      let doing = busy.has(device.address)
                      let error = errors.get(device.address)
                      return (
                        <li key={device.address} class="row">
                          <span class="row-main">
                            <strong>{deviceName(device)}</strong>
                            <span class="muted">{doing ? BUSY_LABELS[busy.get(device.address)!] : kindLabel(device.icon)}</span>
                            {error && <span class="error">{error}</span>}
                          </span>
                          <span class="row-side">
                            <button type="button" class="primary" disabled={doing} mix={on('click', () => run(device.address, 'pairing', () => bluetooth!.pair(device.address)))}>
                              Pair
                            </button>
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </>
            )}
          </>
        )}
      </div>
    )
  }
})
