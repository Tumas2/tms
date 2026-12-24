#!/usr/bin/python3
# Remote buttons on the TV box: what each button of a remote does, set on the
# "This box" page and kept in TMS per kind of remote. Installed as /usr/local/bin/tms-keys, run as root by
# tms-keys.service. Only remotes with something set are touched: this takes their presses for itself (nothing
# else sees them) and passes them on, changed where set, through one virtual device ("TMS keys"), so the TV
# app, the video player and the emulators all get the same. Everything else plugged in works as it is, so a
# keyboard always works to put a remote right. No extra packages: plain Linux input calls.
#
# The folder (TMS_KEYS_DIR, the app's data folder/keys) holds:
#   mappings.json  written by the TV app: {"usb:1915:1025": {"KEY_POWER": "tv-power", "BTN_RIGHT": "back"}}
#   learn          written by the TV app while the page asks for a button: the time (s) it ends. Every button
#                  is then only noted, not passed on, so even Power can be chosen safely.
#   status.json    written here: the remotes plugged in and the last button pressed while learning.

import fcntl
import json
import os
import pwd
import re
import select
import struct
import subprocess
import sys
import threading
import time

KEYS_DIR = os.environ.get('TMS_KEYS_DIR', '/home/tms/.local/share/se.tums.tms/keys')
USER = os.environ.get('TMS_KEYS_USER', 'tms')
OWN_NAME = 'TMS keys'
OWN_POINTER = 'TMS pointer'

EV_SYN, EV_KEY, EV_REL, EV_MSC = 0, 1, 2, 4
EVENT = struct.Struct('llHHi')
EVIOCGRAB = 0x40044590
UI_SET_EVBIT, UI_SET_KEYBIT, UI_SET_RELBIT = 0x40045564, 0x40045565, 0x40045566
UI_DEV_SETUP, UI_DEV_CREATE = 0x405c5503, 0x5501

# What a button can do (the page's list): a key the TV app, the player and the emulators know, or a job done here.
KEY_ACTIONS = {
    'back': 'KEY_ESC',
    'home': 'KEY_HOMEPAGE',
    'ok': 'KEY_ENTER',
    'up': 'KEY_UP',
    'down': 'KEY_DOWN',
    'left': 'KEY_LEFT',
    'right': 'KEY_RIGHT',
    'play-pause': 'KEY_PLAYPAUSE',
}
JOBS = {'tv-power', 'volume-up', 'volume-down', 'box-off', 'nothing'}


def key_codes():
    codes, names = {}, {}
    try:
        for line in open('/usr/include/linux/input-event-codes.h'):
            m = re.match(r'#define\s+((?:KEY|BTN)_\w+)\s+(0x[0-9a-fA-F]+|\d+)\b', line)
            if m:
                code = int(m.group(2), 0)
                codes[m.group(1)] = code
                names.setdefault(code, m.group(1))
    except OSError:
        pass
    # Without the header (it's in linux-libc-dev): the ones the actions need.
    for name, code in {'KEY_ESC': 1, 'KEY_ENTER': 28, 'KEY_UP': 103, 'KEY_LEFT': 105, 'KEY_RIGHT': 106,
                       'KEY_DOWN': 108, 'KEY_PLAYPAUSE': 164, 'KEY_HOMEPAGE': 172}.items():
        codes.setdefault(name, code)
    return codes, names


CODES, NAMES = key_codes()


def log(text):
    print(text, flush=True)


def read_json(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_status(status):
    try:
        make_folder()
        tmp = os.path.join(KEYS_DIR, '.status.json')
        with open(tmp, 'w') as f:
            json.dump(status, f)
        os.chmod(tmp, 0o644)
        os.replace(tmp, os.path.join(KEYS_DIR, 'status.json'))
    except OSError as e:
        log(f'status: {e}')


# --- Devices ---

BUSES = {0x03: 'usb', 0x05: 'bluetooth', 0x1e: 'cec', 0x19: 'host'}


def sysfs(event, name):
    try:
        with open(f'/sys/class/input/{event}/device/{name}') as f:
            return f.read().strip()
    except OSError:
        return ''


def remote_kind(event):
    """The kind of remote, the same for every part of it ("usb:1915:1025"), and its name without the part."""
    bus = int(sysfs(event, 'id/bustype') or '0', 16)
    kind = f"{BUSES.get(bus, format(bus, 'x'))}:{sysfs(event, 'id/vendor')}:{sysfs(event, 'id/product')}"
    name = re.sub(r'\s+(Mouse|Keyboard|Consumer Control|System Control)$', '', sysfs(event, 'name'))
    if bus == 0x1e:
        name = 'The TV’s remote (HDMI-CEC)'
    return kind, name


def key_bits(event):
    """The buttons a device has (sysfs lists them as hex words, highest first)."""
    words = sysfs(event, 'capabilities/key').split()
    bits, width = set(), 64 if sys.maxsize > 2**32 else 32
    for i, word in enumerate(reversed(words)):
        n = int(word, 16)
        while n:
            low = n & -n
            bits.add(i * width + low.bit_length() - 1)
            n ^= low
    return bits


# Game controllers (BTN_JOYSTICK, BTN_GAMEPAD…) are left alone: the games read them as controllers.
PAD_BUTTONS = set(range(0x120, 0x140))


def is_remote(event):
    bits = key_bits(event)
    return bool(bits) and not bits & PAD_BUTTONS


def is_mouse(event):
    """Whether it moves a pointer (a mouse, or a remote's mouse mode)."""
    return any(int(word, 16) for word in sysfs(event, 'capabilities/rel').split()) and 0x110 in key_bits(event)


class Device:
    def __init__(self, event):
        self.event = event
        self.kind, self.name = remote_kind(event)
        self.mouse = is_mouse(event)
        self.fd = os.open(f'/dev/input/{event}', os.O_RDONLY | os.O_NONBLOCK)
        self.grabbed = False
        self.down = {}

    def grab(self, on):
        if on == self.grabbed:
            return
        try:
            fcntl.ioctl(self.fd, EVIOCGRAB, 1 if on else 0)
            self.grabbed = on
        except OSError as e:
            log(f'{self.event}: grab {on}: {e}')

    def close(self):
        try:
            os.close(self.fd)
        except OSError:
            pass


# --- The virtual devices the presses go on from: one keyboard, one pointer (one device with both isn't taken as a mouse) ---

MOUSE_BUTTONS = range(0x110, 0x118)


class Uinput:
    def __init__(self, name, keys, rels):
        self.fd = os.open('/dev/uinput', os.O_WRONLY | os.O_NONBLOCK)
        self.dirty = False
        for ev in (EV_KEY, EV_SYN) + ((EV_REL,) if rels else ()):
            fcntl.ioctl(self.fd, UI_SET_EVBIT, ev)
        for code in keys:
            fcntl.ioctl(self.fd, UI_SET_KEYBIT, code)
        for rel in rels:
            fcntl.ioctl(self.fd, UI_SET_RELBIT, rel)
        # struct uinput_setup: input_id (bustype, vendor, product, version), name[80], ff_effects_max
        setup = struct.pack('HHHH80sI', 0x06, 0x544d, 0x0001 if not rels else 0x0002, 1, name.encode(), 0)
        fcntl.ioctl(self.fd, UI_DEV_SETUP, setup)
        fcntl.ioctl(self.fd, UI_DEV_CREATE)

    def send(self, type_, code, value):
        os.write(self.fd, EVENT.pack(0, 0, type_, code, value))
        self.dirty = True

    def sync(self):
        if self.dirty:
            os.write(self.fd, EVENT.pack(0, 0, EV_SYN, 0, 0))
            self.dirty = False


class Output:
    def __init__(self):
        # Keys, not mouse, controller or tablet buttons (or it would look like a game controller).
        self.keys = Uinput(OWN_NAME, [*range(1, 0x100), *range(0x160, 0x2c0)], ())
        # X, Y, HWHEEL, WHEEL, WHEEL_HI_RES, HWHEEL_HI_RES
        self.pointer = Uinput(OWN_POINTER, list(MOUSE_BUTTONS), (0, 1, 6, 8, 11, 12))

    def nudge(self):
        """One pixel there and back."""
        for step in (1, -1):
            self.pointer.send(EV_REL, 0, step)
            self.pointer.sync()
            time.sleep(0.05)

    def send(self, type_, code, value):
        if type_ == EV_SYN:
            self.keys.sync()
            self.pointer.sync()
        elif type_ == EV_REL or (type_ == EV_KEY and code in MOUSE_BUTTONS):
            self.pointer.send(type_, code, value)
        else:
            self.keys.send(type_, code, value)

    def key(self, code, value):
        self.send(EV_KEY, code, value)
        self.send(EV_SYN, 0, 0)


class Stillness:
    """Makes the pages hide the mouse pointer. cage draws one in the middle of the screen when the TV app starts and whenever
    a mouse is plugged in (many controllers and remotes say they're one), and the app gets to hide it only once it moves:
    a pixel is enough."""

    # Seconds after the TV app started (its page takes a while), and after the rest.
    AFTER_START = (5, 10, 20, 40)
    AFTER = (2, 5)

    def __init__(self):
        self.running = {}
        self.at = []

    def changed(self, now, delays=AFTER):
        self.at = sorted(self.at + [now + d for d in delays])

    def look(self, now, running):
        """running: the pids of the TV app, the video player and the emulators, by name."""
        if running.get('tms', set()) - self.running.get('tms', set()):
            self.changed(now, self.AFTER_START)
        elif any(self.running.get(name, set()) - pids for name, pids in running.items() if name != 'tms'):
            # A video or game ended: the app's page is in front again.
            self.changed(now)
        self.running = running

    def due(self, now):
        due = [t for t in self.at if t <= now]
        self.at = [t for t in self.at if t > now]
        return bool(due)


def running(names=('tms', 'mpv', 'retroarch', 'eden')):
    found = {name: set() for name in names}
    for pid in os.listdir('/proc'):
        if pid.isdigit():
            try:
                with open(f'/proc/{pid}/comm') as file:
                    name = file.read().strip()
            except OSError:
                continue
            if name in found:
                found[name].add(pid)
    return found


# --- Jobs done here ---

def as_user(*command):
    user = pwd.getpwnam(USER)
    env = {'XDG_RUNTIME_DIR': f'/run/user/{user.pw_uid}', 'PATH': '/usr/bin:/bin', 'HOME': user.pw_dir}
    subprocess.run(['runuser', '-u', USER, '--', 'env', *[f'{k}={v}' for k, v in env.items()], *command],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)


def tv_power():
    """The TV on or off over HDMI-CEC; nothing when the TV doesn't answer (no CEC, or a cable without it)."""
    for dev in sorted(p for p in os.listdir('/dev') if p.startswith('cec')):
        dev = f'/dev/{dev}'
        try:
            out = subprocess.run(['cec-ctl', '-d', dev, '--to', '0', '--give-device-power-status'],
                                 capture_output=True, text=True, timeout=10).stdout
        except (OSError, subprocess.SubprocessError):
            continue
        m = re.search(r'pwr-state:\s*(\S+)', out)
        if not m:
            continue
        state = m.group(1)
        log(f'tv-power: {dev} says {state}')
        if state in ('on', 'to-on'):
            subprocess.run(['cec-ctl', '-d', dev, '--to', '0', '--standby'], capture_output=True, timeout=10)
        else:
            subprocess.run(['cec-ctl', '-d', dev, '--to', '0', '--image-view-on'], capture_output=True, timeout=10)
            address = re.search(r'Physical Address\s*:\s*(\S+)', subprocess.run(
                ['cec-ctl', '-d', dev], capture_output=True, text=True, timeout=10).stdout)
            if address and address.group(1) != 'f.f.f.f':
                subprocess.run(['cec-ctl', '-d', dev, '--to', '0', '--active-source', f'phys-addr={address.group(1)}'],
                               capture_output=True, timeout=10)
        return
    log('tv-power: no TV answered over CEC')


last_job = {}


def job(action, value):
    # Volume repeats while held; the rest once per press, and not twice within 2 s (a bouncing button).
    if action in ('volume-up', 'volume-down'):
        if value in (1, 2):
            step = '5%+' if action == 'volume-up' else '5%-'
            threading.Thread(target=as_user, args=('wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', step),
                             daemon=True).start()
        return
    if value != 1 or time.time() - last_job.get(action, 0) < 2:
        return
    last_job[action] = time.time()
    if action == 'tv-power':
        threading.Thread(target=tv_power, daemon=True).start()
    elif action == 'box-off':
        log('box-off: turning the box off')
        subprocess.Popen(['systemctl', 'poweroff'])


# --- Main loop ---

def make_folder():
    """The folder shared with the TV app, with every folder on the way to it the user's own. This runs as root, and before
    the app on a new box: folders it left as root's kept the app from saving anything, so it closed right away."""
    user = pwd.getpwnam(USER)
    path = user.pw_dir
    if not KEYS_DIR.startswith(path + '/'):
        os.makedirs(KEYS_DIR, exist_ok=True)
        os.chown(KEYS_DIR, user.pw_uid, user.pw_gid)
        return
    for name in os.path.relpath(KEYS_DIR, path).split('/'):
        path = os.path.join(path, name)
        if not os.path.isdir(path):
            os.mkdir(path)
        if os.stat(path).st_uid == 0:
            os.chown(path, user.pw_uid, user.pw_gid)


def main():
    out = Output()
    devices = {}
    still = Stillness()
    mappings, mappings_seen = {}, None
    status = {'devices': [], 'last': None}
    learning_until = 0.0
    next_scan = 0.0
    log(f'tms-keys: {KEYS_DIR}')
    make_folder()
    while True:
        now = time.time()
        if now >= next_scan:
            next_scan = now + 1
            # New and removed devices (each part of a remote is its own event device).
            present = set()
            for event in os.listdir('/dev/input'):
                if not event.startswith('event') or sysfs(event, 'name') in (OWN_NAME, OWN_POINTER) or not is_remote(event):
                    continue
                present.add(event)
                if event not in devices:
                    try:
                        devices[event] = Device(event)
                        log(f'{event}: {devices[event].name} ({devices[event].kind})')
                        if devices[event].mouse:
                            still.changed(now)
                    except OSError as e:
                        log(f'{event}: {e}')
            for event in set(devices) - present:
                devices.pop(event).close()
            still.look(now, running())
            if still.due(now):
                out.nudge()
            # The settings, when changed.
            path = os.path.join(KEYS_DIR, 'mappings.json')
            try:
                seen = os.stat(path).st_mtime_ns
            except OSError:
                seen = None
            if seen != mappings_seen:
                mappings_seen = seen
                loaded = read_json(path, {})
                mappings = {k: {b: a for b, a in v.items() if a in KEY_ACTIONS or a in JOBS}
                            for k, v in loaded.items() if isinstance(v, dict)} if isinstance(loaded, dict) else {}
                log(f'mappings: {mappings}')
            try:
                learning_until = float(open(os.path.join(KEYS_DIR, 'learn')).read().strip() or 0)
            except (OSError, ValueError):
                learning_until = 0.0
            learning = learning_until > now
            for d in devices.values():
                d.grab(learning or bool(mappings.get(d.kind)))
            kinds = {}
            for d in devices.values():
                kinds.setdefault(d.kind, d.name)
            listed = [{'kind': k, 'name': n} for k, n in sorted(kinds.items(), key=lambda x: x[1])]
            if listed != status['devices'] or status.get('learning') != learning:
                status['devices'] = listed
                status['learning'] = learning
                write_status(status)

        learning = learning_until > time.time()
        by_fd = {d.fd: d for d in devices.values() if d.grabbed}
        ready, _, _ = select.select(list(by_fd), [], [], 0.5)
        for fd in ready:
            d = by_fd[fd]
            try:
                data = os.read(fd, EVENT.size * 64)
            except BlockingIOError:
                continue
            except OSError:
                devices.pop(d.event, None)
                d.close()
                continue
            for i in range(0, len(data) - EVENT.size + 1, EVENT.size):
                _, _, type_, code, value = EVENT.unpack_from(data, i)
                if learning:
                    if type_ == EV_KEY and value == 1:
                        status['last'] = {'kind': d.kind, 'name': d.name, 'button': NAMES.get(code, str(code)),
                                          'at': int(time.time() * 1000)}
                        write_status(status)
                    continue
                if type_ == EV_MSC:
                    continue
                if type_ == EV_KEY:
                    action = mappings.get(d.kind, {}).get(NAMES.get(code, str(code)))
                    if action in KEY_ACTIONS:
                        out.key(CODES[KEY_ACTIONS[action]], value)
                        continue
                    if action:
                        job(action, value)
                        continue
                out.send(type_, code, value)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
