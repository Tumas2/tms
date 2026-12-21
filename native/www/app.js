// Start page: find the TMS server, remember it, and open its pages.
// Server pages come back here through window.tmsApp.chooseServer (#choose).

const SAVED_KEY = 'tms.server';
const DEFAULT_PORT = 4100;
const invoke = window.__TAURI__?.core?.invoke;
const screen = document.getElementById('screen');

// --- Bridge levels: a missing level is level 1 ---

function appBridge() {
  return window.tmsApp?.bridge ?? { oldest: 1, newest: 1 };
}

// 'ok'; 'server' when the server is too old for this app; 'app' when this app is too old for the
// server (its pages say so). Other differences are the server pages' to show.
function needsUpdate(server) {
  const app = appBridge();
  if (server.bridge.level < app.oldest) return 'server';
  if (server.bridge.oldest > app.newest) return 'app';
  return 'ok';
}

// --- Saved server: { id, name, url, bridge } ---

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(SAVED_KEY));
  } catch {
    return null;
  }
}

async function openServer(server, page = null) {
  const update = needsUpdate(server);
  if (update === 'server') return serverTooOldScreen(server);
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(server));
  } catch {}
  // Lets the server's pages use the downloads, and syncs them in the background. An app too old
  // for the server only opens its pages, which say to update the app.
  try {
    const { id, name, url } = server;
    await invoke?.('server_connected', { server: { id, name, url }, appTooOld: update === 'app' });
  } catch (err) {
    console.warn('server_connected failed', err);
  }
  // The TV box (the desktop app in TV mode) opens TMS's TV view, which then stays on.
  const tv = window.tmsApp?.box && !page;
  location.replace(page ?? (tv ? new URL('/tv', server.url).href : server.url));
}

// Away from home: the offline pages, if anything from this server is on the device
async function openOffline(saved) {
  try {
    const found = await invoke?.('offline_open', { serverId: saved.id });
    if (found?.url) {
      location.replace(found.url);
      return true;
    }
    if (found?.oldPages) {
      oldOfflinePagesScreen(saved);
      return true;
    }
  } catch (err) {
    console.warn('offline_open failed', err);
  }
  return false;
}

// --- Finding servers ---

// Asks the server who it is. Returns { id, name, url, bridge: { level, oldest } } or null.
async function check(url, ms = 2500) {
  try {
    const res = await fetch(`${url}/api/server`, { signal: AbortSignal.timeout(ms), cache: 'no-store' });
    if (!res.ok) return null;
    const info = await res.json();
    if (info?.app !== 'tms') return null;
    const bridge = { level: info.bridge?.level ?? 1, oldest: info.bridge?.oldest ?? 1 };
    return { id: info.id, name: info.name || url, url, bridge };
  } catch {
    return null;
  }
}

// Servers announced over mDNS, each with the first address that answers
async function findServers() {
  if (!invoke) return [];
  let announced = [];
  try {
    announced = await invoke('discover', { seconds: 3 });
  } catch (err) {
    console.warn('discover failed', err);
  }
  const checked = await Promise.all(
    announced.map((found) =>
      Promise.any(found.urls.map(async (url) => (await check(url)) ?? Promise.reject())).catch(() => null),
    ),
  );
  const byId = new Map();
  for (const server of checked) {
    if (server && !byId.has(server.id)) byId.set(server.id, server);
  }
  return [...byId.values()];
}

// "192.168.1.10" → try port 4100, then port 80. A typed port is used as is.
function addressesFor(text) {
  let typed = text.trim();
  if (!typed) return [];
  if (!/^https?:\/\//i.test(typed)) typed = `http://${typed}`;
  let url;
  try {
    url = new URL(typed);
  } catch {
    return [];
  }
  const hasPort = /^https?:\/\/[^/]*:\d+/i.test(typed);
  return hasPort ? [url.origin] : [`${url.protocol}//${url.host}:${DEFAULT_PORT}`, url.origin];
}

// Android 17 asks the user before the app may use the home network
function localNetworkAllowed() {
  const android = window.TmsAndroid;
  if (!android) return Promise.resolve(true);
  const state = android.localNetwork();
  if (state !== 'asking') return Promise.resolve(state === 'granted');
  return new Promise((resolve) =>
    addEventListener('tms-local-network', () => resolve(android.localNetwork() === 'granted'), { once: true }),
  );
}

// --- Screens ---

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function show(...nodes) {
  screen.classList.remove('wide');
  screen.replaceChildren(...nodes);
  // On the TV box the first choice has the focus, ready for the remote or a controller.
  if (onTv) screen.querySelector('button.server, button.primary, button')?.focus();
}

function message(title, text) {
  show(el('h1', { textContent: title }), text ? el('p', { className: 'muted', textContent: text }) : '');
}

function button(text, onclick, className = '') {
  return el('button', { type: 'button', textContent: text, onclick, className });
}

function chooseScreen(servers) {
  const list = el(
    'div',
    { className: 'list' },
    ...servers.map((server) =>
      el(
        'button',
        { type: 'button', className: 'server', onclick: () => openServer(server) },
        el('strong', { textContent: server.name }),
        el('span', { textContent: server.url.replace(/^https?:\/\//, '') }),
        updateNote(server),
      ),
    ),
  );

  const input = el('input', {
    id: 'address',
    type: 'text',
    inputMode: 'url',
    autocapitalize: 'off',
    autocomplete: 'off',
    spellcheck: false,
    placeholder: '192.168.0.10',
  });
  const error = el('p', { className: 'error' });
  const connect = button('Connect', () => connectTo(input.value), 'primary');
  input.addEventListener('keydown', (e) => e.key === 'Enter' && connect.click());

  async function connectTo(text) {
    error.textContent = '';
    connect.disabled = true;
    connect.textContent = 'Connecting…';
    for (const url of addressesFor(text)) {
      const server = await check(url);
      if (server) return openServer(server);
    }
    connect.disabled = false;
    connect.textContent = 'Connect';
    error.textContent = text.trim() ? "Can't reach that address." : 'Type the address first.';
  }

  show(
    el('h1', { textContent: servers.length ? 'Choose a server' : 'No TMS found' }),
    servers.length ? list : el('p', { className: 'muted', textContent: 'Make sure you are on the same Wi‑Fi.' }),
    el('label', { htmlFor: 'address', textContent: 'Or type the address' }),
    input,
    error,
    el('div', { className: 'actions' }, connect, button('Look again', () => lookForServers(false))),
  );
}

function cantReachScreen(saved) {
  // The TV box keeps asking every 10 seconds while this shows, and opens TMS once it answers.
  const shown = ++cantReachShown;
  const retry = async () => {
    if (shown !== cantReachShown || !screen.contains(note)) return;
    const here = await check(saved.url);
    if (shown !== cantReachShown || !screen.contains(note)) return;
    if (here?.id === saved.id) return openServer(here);
    setTimeout(retry, 10_000);
  };
  const note = el('p', { className: 'muted', textContent: onTv ? 'Make sure the box is on the same Wi‑Fi. Still trying…' : 'Make sure you are on the same Wi‑Fi.' });
  if (onTv) setTimeout(retry, 10_000);
  show(
    el('h1', { textContent: `Can't reach ${saved.name}` }),
    note,
    el(
      'div',
      { className: 'actions' },
      button('Try again', start, 'primary'),
      button('Choose another server', () => lookForServers(false)),
    ),
  );
}

// In the list of servers: which side needs an update, if one does
function updateNote(server) {
  const update = needsUpdate(server);
  if (update === 'ok') return '';
  const text = update === 'server' ? 'TMS needs an update' : 'The app needs an update';
  return el('span', { className: 'update', textContent: text });
}

function serverTooOldScreen(server) {
  show(
    el('h1', { textContent: `${server.name} needs an update` }),
    el('p', { textContent: 'This TMS is too old for the app. Update TMS on the server, then try again.' }),
    el(
      'div',
      { className: 'actions' },
      button('Try again', async () => openServer((await check(server.url)) ?? server), 'primary'),
      button('Choose another server', () => lookForServers(false)),
    ),
  );
}

function oldOfflinePagesScreen(saved) {
  show(
    el('h1', { textContent: `Can't reach ${saved.name}` }),
    el('p', { textContent: 'Your downloads are here, but the app was updated. Connect to TMS at home once to update the offline pages.' }),
    el(
      'div',
      { className: 'actions' },
      button('Try again', start, 'primary'),
      button('Choose another server', () => lookForServers(false)),
    ),
  );
}

let waitingForNetwork = false;

function needNetworkScreen() {
  waitingForNetwork = true;
  show(
    el('h1', { textContent: 'TMS needs your home network' }),
    el('p', { textContent: 'Tap Allow when Android asks.' }),
    el('p', { className: 'muted', textContent: 'No question? Allow it in Settings › Apps › TMS › Permissions.' }),
    el(
      'div',
      { className: 'actions' },
      button('Allow', () => window.TmsAndroid?.askLocalNetwork(), 'primary'),
      button('Try again', start),
    ),
  );
}

// --- The TV box: a remote or a controller ---
// The TV box opens this page too (choosing a server, can't reach it…). Its arrow keys move between
// the buttons and the address field, Enter picks; a controller's d-pad and A do the same, B goes
// back to the list. The server's pages do this themselves (tv.tsx, gamepad-keys.ts).

const onTv = Boolean(window.tmsApp?.box);

function focusables() {
  return [...screen.querySelectorAll('button:not([disabled]), input')];
}

// The nearest choice in a direction ('up', 'down', 'left', 'right'), by where things are on screen, so the
// keyboard's grid works as well as a list. Nothing in that direction: stays.
function moveFocus(direction) {
  const all = focusables();
  if (!all.length) return;
  const from = document.activeElement;
  if (!all.includes(from)) return all[0].focus();
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  let best = null;
  let bestScore = Infinity;
  for (const node of all) {
    if (node === from) continue;
    const b = node.getBoundingClientRect();
    const dx = b.left + b.width / 2 - ax;
    const dy = b.top + b.height / 2 - ay;
    const ahead = { up: -dy, down: dy, left: -dx, right: dx }[direction];
    if (ahead <= 1) continue;
    const across = direction === 'up' || direction === 'down' ? Math.abs(dx) : Math.abs(dy);
    const score = ahead + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = node;
    }
  }
  best?.focus();
}

// What Back does on the screen shown (the remote's Back is Escape; a controller's B).
let backAction = null;
// The keyboard's shortcuts, while it shows: L deletes, R adds a space (like the TV view's keyboard).
let keyboardKeys = null;

if (onTv) {
  addEventListener('keydown', (e) => {
    const typing = document.activeElement?.tagName === 'INPUT';
    const dirs = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (dirs[e.key] && !(typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) moveFocus(dirs[e.key]);
    else if (['Escape', 'BrowserBack', 'GoBack'].includes(e.key) && backAction) backAction();
    // A keyboard plugged in types into the on-screen keyboard's text too.
    else if (keyboardKeys && !typing && e.key.length === 1 && !e.ctrlKey && !e.altKey) keyboardKeys.type(e.key);
    else if (keyboardKeys && !typing && e.key === 'Backspace') keyboardKeys.erase();
    else return;
    e.preventDefault();
  });

  // Standard gamepad layout: 0 A, 1 B, 4 L, 5 R, 12 up, 13 down, 14 left, 15 right; and the left stick.
  const held = new Set();
  const pressedOnce = (pad, index) => {
    const down = pad.buttons[index]?.pressed;
    const key = `${pad.index}:${index}`;
    if (down && !held.has(key)) {
      held.add(key);
      return true;
    }
    if (!down) held.delete(key);
    return false;
  };
  const stick = (pad, name, value) => {
    const key = `${pad.index}:${name}`;
    if (value && !held.has(key)) {
      held.add(key);
      return true;
    }
    if (!value) held.delete(key);
    return false;
  };
  const poll = () => {
    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad?.connected) continue;
      const [x = 0, y = 0] = pad.axes;
      if (pressedOnce(pad, 12) | stick(pad, 'up', y < -0.6)) moveFocus('up');
      if (pressedOnce(pad, 13) | stick(pad, 'down', y > 0.6)) moveFocus('down');
      if (pressedOnce(pad, 14) | stick(pad, 'left', x < -0.6)) moveFocus('left');
      if (pressedOnce(pad, 15) | stick(pad, 'right', x > 0.6)) moveFocus('right');
      if (pressedOnce(pad, 0)) document.activeElement?.click?.();
      if (pressedOnce(pad, 1)) (backAction ?? (() => lookForServers(false)))();
      if (pressedOnce(pad, 4)) keyboardKeys?.erase();
      if (pressedOnce(pad, 5)) keyboardKeys?.type(' ');
    }
    requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
}

// --- Setup on the TV box: welcome and Wi-Fi ---
// Before TMS can be reached, even on this box: a friend's box comes with no network cable. Shown when there's
// neither a cable nor Wi-Fi. The rest of the setup (time zone, name, media…) is TMS's own pages.

const WELCOMED_KEY = 'tms.setup.welcomed';
const wifi = window.tmsApp?.box?.wifi;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Online: a cable, or Wi-Fi with an address.
function online(state) {
  return Boolean(state?.cable || (state?.connected && state?.address));
}

// Not online: waits a little when a known network is in range (the box joins it by itself after starting).
// Returns the last state.
async function waitForNetwork() {
  let state = null;
  for (let waited = 0; waited <= 20_000; waited += 2000) {
    try {
      state = await wifi.state();
    } catch {
      return null;
    }
    if (online(state)) return state;
    const known = state?.networks?.some((network) => network.saved);
    if (!known && waited >= 4000) return state;
    if (waited === 0) message('Connecting to the network…');
    await sleep(2000);
  }
  return state;
}

function welcomeScreen(next) {
  backAction = null;
  show(
    el('div', { className: 'welcome-mark', textContent: 'T' }),
    el('h1', { className: 'center', textContent: 'Welcome to TMS' }),
    el('p', { className: 'muted center', textContent: 'A few quick steps and your box is ready.' }),
    el('div', { className: 'actions' }, button('Press OK to start', () => {
      try {
        localStorage.setItem(WELCOMED_KEY, '1');
      } catch {}
      next();
    }, 'primary')),
    el('p', { className: 'muted center small', textContent: "Use your TV remote, a game controller or a keyboard. If OK does nothing, check that HDMI-CEC (Anynet+ on Samsung) is on in your TV's settings, or plug in a controller." }),
  );
}

function signalWords(signal) {
  return signal >= 70 ? 'strong' : signal >= 45 ? 'good' : 'weak';
}

async function wifiScreen(state = null, note = '') {
  backAction = null;
  keyboardKeys = null;
  if (!state) {
    message('Looking for Wi-Fi…');
    try {
      await wifi.scan();
      await sleep(3000);
    } catch {}
    try {
      state = await wifi.state();
    } catch (err) {
      state = { networks: [] };
      note = String(err);
    }
  }
  if (online(state)) return start();
  const networks = state.networks ?? [];
  show(
    el('p', { className: 'muted step', textContent: 'Setup · Wi-Fi' }),
    el('h1', { textContent: 'Connect to Wi-Fi' }),
    el('p', { className: 'muted', textContent: 'Pick your home network. With a network cable plugged in, this step is skipped.' }),
    note ? el('p', { className: 'error', textContent: note }) : '',
    networks.length
      ? el(
          'div',
          { className: 'list' },
          ...networks.slice(0, 8).map((network) =>
            el(
              'button',
              { type: 'button', className: 'server', onclick: () => chooseNetwork(network) },
              el('strong', { textContent: network.ssid }),
              el('span', { textContent: `${network.secure ? 'Locked' : 'Open'} · ${signalWords(network.signal)}${network.saved ? ' · saved' : ''}` }),
            ),
          ),
        )
      : el('p', { textContent: 'No networks found yet.' }),
    el(
      'div',
      { className: 'actions row' },
      button('Look again', () => wifiScreen()),
      button('Network not listed…', () => keyboardScreen({ title: 'Network name', label: 'Name', action: 'Next', done: (ssid) => passwordFor({ ssid, secure: true }) })),
    ),
  );
}

function chooseNetwork(network) {
  if (network.saved || !network.secure) return joinNetwork(network.ssid, null);
  passwordFor(network);
}

function passwordFor(network, note = '') {
  keyboardScreen({
    title: `Password for “${network.ssid}”`,
    label: 'Password',
    secret: true,
    action: 'Connect',
    note,
    done: (password) => joinNetwork(network.ssid, password, network),
  });
}

async function joinNetwork(ssid, password, network = { ssid, secure: true }) {
  backAction = null;
  keyboardKeys = null;
  message(`Connecting to ${ssid}…`, 'This can take up to half a minute.');
  try {
    await wifi.connect(ssid, password ?? '');
  } catch (err) {
    // A wrong password, or a saved network that no longer works: ask for the password (again).
    return network.secure ? passwordFor(network, String(err)) : wifiScreen(null, String(err));
  }
  for (let waited = 0; waited < 15_000; waited += 1000) {
    if (online(await wifi.state().catch(() => null))) return start();
    await sleep(1000);
  }
  start();
}

// --- The on-screen keyboard (setup): like the TV view's (app/ui/public/tv-keyboard.ts), with capitals,
// more symbols, Show password and Clear, for Wi-Fi passwords.

const LAYOUTS = {
  lower: ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm-._'],
  upper: ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL"', 'ZXCVBNM,?!'],
  symbols: ['1234567890', '!@#$%^&*()', '+=<>[]{}/\\', '~`|:;?,€£_'],
};

function keyboardScreen({ title, label, secret = false, action, note = '', done }) {
  let layout = 'lower';
  let showing = !secret;
  const input = el('input', { id: 'typed', type: secret ? 'password' : 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  const keys = el('div', { className: 'keys' });
  const back = () => {
    keyboardKeys = null;
    wifiScreen();
  };

  const key = (text, onclick, span = 1, className = '') => {
    const node = button(text, onclick, `key ${className}`);
    node.style.gridColumn = `span ${span}`;
    return node;
  };
  const type = (text) => {
    input.value += text;
  };
  const erase = () => {
    input.value = input.value.slice(0, -1);
  };
  keyboardKeys = { type, erase };

  const draw = () => {
    // Keeps the remote on the same spot when the layout changes.
    const at = [...keys.children].indexOf(document.activeElement);
    keys.replaceChildren(
      ...LAYOUTS[layout].flatMap((row) => [...row].map((ch) => key(ch, () => type(ch)))),
      key(layout === 'upper' ? 'abc' : 'ABC', () => {
        layout = layout === 'upper' ? 'lower' : 'upper';
        draw();
      }, 2),
      key(layout === 'symbols' ? 'abc' : '#+=', () => {
        layout = layout === 'symbols' ? 'lower' : 'symbols';
        draw();
      }, 2),
      key('Space', () => type(' '), 3),
      key('Delete', erase, 3),
      secret
        ? key(showing ? 'Hide password' : 'Show password', () => {
            showing = !showing;
            input.type = showing ? 'text' : 'password';
            draw();
          }, 4)
        : key('', () => {}, 4, 'blank'),
      key('Clear', () => {
        input.value = '';
      }, 2),
      key(action, () => input.value && done(input.value), 4, 'primary'),
    );
    keys.querySelector('.blank')?.setAttribute('disabled', '');
    (keys.children[at] ?? keys.children[11])?.focus();
  };

  show(
    el('p', { className: 'muted step', textContent: 'Setup · Wi-Fi' }),
    el('h1', { textContent: title }),
    note ? el('p', { className: 'error', textContent: note }) : '',
    el('label', { htmlFor: 'typed', textContent: label }),
    input,
    keys,
    el('p', { className: 'muted small', textContent: 'Arrows move, OK types, Back goes back. Controller: L deletes, R adds a space.' }),
  );
  screen.classList.add('wide');
  input.addEventListener('keydown', (e) => e.key === 'Enter' && input.value && done(input.value));
  backAction = back;
  draw();
}

// --- Flow ---

// The TV box: TMS may still be starting when the box is switched on. So it keeps asking for 2 minutes from the app's start, saying TMS is
// starting, before it shows the error; and after the error it keeps asking in the background.
const STARTUP_WAIT = 120_000;
const appStarted = Date.now();
let cantReachShown = 0;

async function reach(url, id = null) {
  for (;;) {
    const server = await check(url);
    if (server && (!id || server.id === id)) return server;
    if (!onTv || Date.now() - appStarted > STARTUP_WAIT) return null;
    message('Starting TMS…', 'This can take a minute after the box is switched on.');
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

async function lookForServers(connectIfOne) {
  message('Looking for TMS…');
  const servers = await findServers();
  if (connectIfOne && servers.length === 1) return openServer(servers[0]);
  chooseScreen(servers);
}

async function start() {
  if (!(await localNetworkAllowed())) return needNetworkScreen();

  const saved = loadSaved();
  if (location.hash === '#choose') return lookForServers(false);
  backAction = null;
  keyboardKeys = null;
  // The TV box with no network: the welcome (first time) and Wi-Fi.
  if (onTv && wifi) {
    const state = await waitForNetwork();
    if (state && !online(state)) {
      let welcomed = false;
      try {
        welcomed = Boolean(localStorage.getItem(WELCOMED_KEY));
      } catch {}
      return welcomed ? wifiScreen(state) : welcomeScreen(() => wifiScreen(state));
    }
  }
  // A server given at start (the desktop app's --server / TMS_SERVER; the TV box's settings).
  // It may name a page on the server, which opens instead of the home page.
  const given = window.tmsApp?.startServer;
  if (given) {
    message('Connecting…');
    const address = new URL(given);
    const server = await reach(address.origin);
    if (server) return openServer(server, address.pathname === '/' ? null : address.href);
  }
  if (!saved) {
    // A box with its own TMS opens it the first time (TMS_DEFAULT_SERVER); then the one it remembers.
    const first = window.tmsApp?.defaultServer;
    if (first) {
      message('Connecting…');
      const server = await reach(new URL(first).origin);
      if (server) return openServer(server);
    }
    return lookForServers(true);
  }

  message(`Connecting to ${saved.name}…`);
  const here = await reach(saved.url, saved.id);
  if (here?.id === saved.id) return openServer(here);

  // The address may have changed: look for the same server id
  message(`Looking for ${saved.name}…`);
  const moved = (await findServers()).find((server) => server.id === saved.id);
  if (moved) return openServer(moved);
  if (await openOffline(saved)) return;
  cantReachScreen(saved);
}

// Allowed later from the "needs your home network" screen
addEventListener('tms-local-network', () => {
  if (waitingForNetwork && window.TmsAndroid?.localNetwork() === 'granted') {
    waitingForNetwork = false;
    start();
  }
});

start();
