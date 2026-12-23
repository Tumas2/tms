#!/usr/bin/python3
"""The TMS box's part of reports about problems (app/media/reports.ts in TMS), as root:
  tms-report ask     TMS asked for the box's own logs (tms-report-ask.path): the TV app, updates, heat, Wi-Fi
  tms-report watch   every 5 minutes (tms-report.timer): a TV app or TMS that keeps stopping, or a TMS that doesn't
                     answer, makes a report by itself, at most once a day, and only when TMS's reports may go by themselves
TMS and this script meet in <TMS's data>/reports. When TMS doesn't run, this script locks and sends the report itself, in
the same format as app/media/report-seal.ts."""
import gzip
import hashlib
import hmac
import json
import os
import random
import re
import subprocess
import sys
import tempfile
import time
import urllib.request

FOLDER = os.environ.get('TMS_REPORTS_FOLDER', '/home/tms/tms/data/reports')
STATE = os.environ.get('TMS_REPORT_STATE', '/var/lib/tms-tv/report.json')
TMS = os.environ.get('TMS_ADDRESS', 'http://localhost:4100')
APP = '/home/tms/.local/share/se.tums.tms'
DAY = 24 * 3600
KEY = """-----BEGIN PUBLIC KEY-----
MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAl6n9j4PvQOF8NMmdFKmW
4iSEbwE4uKG8Kp/vJbQnT3vwlnxXjcDsGBjlnyXFILFEyyytlzJ/vUPFdalmuqSK
Bg3+msf179UbtSnsRSnn71gW1VWFoCthrLk3ZJ49VnQXlKySstYgjU5CtvWd76GO
r8XdEHCDY0xS7lWIemNj/mISd0FS/S00F6SeiDS88jTZ1wgWQm7SVDyUwMAKaXn6
WKsV/dtNhMk/m9PM+7rm/AKVnBzK0/5hy+zw9W+3WuR4P+jlbyJomS9HEeScG+Z1
15cJSq83KG6q2Il2QsjrofkfrvMLEgcY0KMfK885xMz8qd9gnmv/CJitOSHPrlVC
fKH7yHxCY4+ngyukQhr7RsTjVJvbbYNhHV3x3JsMGHbM/t/6L7e+qO28Ke6HNu8+
wjseVnBuzOPkI1AXfzRak8Esi01J2XS5Dv/syeDfQ0gtdUOrNyz1pK5i8WuDqF+S
8A7r1rLr08IFT0PJAxdUwcPpYzxC899EQa+eyajCPWrWozOx/EtqpuDy6hbHV46O
Q7CthuVSReT/DWaM642NvjHk6d9sAXcQwFwn/9VklkuPA/377j+jw/HoGKrvPCDs
GYNUUu+T7JNXROH91aUw0KpmWVC3LrAbKYbmNAjXlfKHBhJF2pOxPl42KAeDFOQm
a3Q6KTgiYWb4tR6p9AAueR0CAwEAAQ==
-----END PUBLIC KEY-----
"""


def run(*command):
    try:
        done = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=15)
        return done.stdout.decode('utf8', 'replace')
    except (OSError, subprocess.TimeoutExpired) as error:
        return f'{error}\n'


def tail(path, most=200_000):
    try:
        with open(path, 'rb') as file:
            file.seek(0, 2)
            file.seek(max(0, file.tell() - most))
            return file.read().decode('utf8', 'replace')
    except OSError:
        return ''


def newest(folder, count):
    try:
        files = [os.path.join(folder, name) for name in os.listdir(folder)]
        return sorted((f for f in files if os.path.isfile(f)), key=os.path.getmtime)[-count:]
    except OSError:
        return []


def journal(unit, lines):
    return run('journalctl', '--no-pager', '-o', 'short-iso', '-n', str(lines), '-u', unit)


def box_logs():
    parts = {
        'versions': 'TV app ' + tail('/var/lib/tms-tv/version').strip() + '\nnot tried again: ' + tail('/var/lib/tms-tv/bad').strip()
        + '\n' + run('uname', '-a') + tail('/proc/device-tree/model').strip('\0') + '\n',
        # throttled: 0x0 is fine; bit 0 and 16: too little power now, or since the start; 2 and 18: too hot.
        'heat and power': run('vcgencmd', 'measure_temp') + run('vcgencmd', 'get_throttled'),
        'memory and space': run('free', '-m') + run('df', '-h', '-x', 'tmpfs', '-x', 'devtmpfs', '-x', 'overlay'),
        'services': run('systemctl', '--no-pager', '--failed') + run('systemctl', 'show', 'tms', 'tms-tv', '-p', 'Id,ActiveState,SubState,Result,NRestarts,ActiveEnterTimestamp'),
        'network': run('ip', '-brief', 'address') + run('nmcli', '-t', '-f', 'DEVICE,TYPE,STATE', 'device'),
        'starts of the box': run('journalctl', '--no-pager', '--list-boots'),
        'TV app': journal('tms-tv', 1500),
        'TV app updates': journal('tms-tv-update', 200),
        'TMS updates': journal('tms-update', 200),
        'TMS': journal('tms', 600),
        'remote': journal('tms-keys', 100) + journal('tms-cec', 100),
        'Wi-Fi': journal('NetworkManager', 200),
        'warnings': run('journalctl', '--no-pager', '-o', 'short-iso', '-n', '400', '-p', 'warning'),
        'kernel': run('journalctl', '--no-pager', '-o', 'short-iso', '-k', '-n', '400'),
    }
    for file in newest(f'{APP}/player/logs', 3):
        parts[f'video {os.path.basename(file)}'] = tail(file, 150_000)
    return ''.join(f'===== {name} =====\n{text}\n' for name, text in parts.items())


def redact(text):
    """The most important of app/media/report-seal.ts's redact, for when TMS doesn't run."""
    text = '\n'.join(line if len(line) < 5000 else line[:5000] + ' [cut]' for line in text.split('\n'))
    text = re.sub(r'(?i)((?:set-)?cookie["\']?\s*[:=]\s*)[^\r\n]+', r'\1[left out]', text)
    text = re.sub(r'(?i)(authorization["\']?\s*[:=]\s*)[^\r\n]+', r'\1[left out]', text)
    text = re.sub(r'(?i)((?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passwd|psk)["\']?\s*[:=]\s*["\']?)[^\s"\'&,}]+', r'\1[left out]', text)
    text = re.sub(r'\b(\w{1,20}://)[^\s/@:"\']{1,200}:[^\s/@"\']{1,200}@', r'\1[left out]@', text)
    return re.sub(r'(https?://(?!localhost|127\.|10\.|192\.168\.)[^\s?"\'<>]{1,2000}\?)[^\s"\'<>]+', r'\1[left out]', text)


def openssl(*args, data):
    return subprocess.run(['openssl', *args], input=data, stdout=subprocess.PIPE, check=True).stdout


def seal(files):
    secrets = os.urandom(80)
    locked = openssl('enc', '-aes-256-cbc', '-K', secrets[:32].hex(), '-iv', secrets[64:].hex(), data=gzip.compress(json.dumps(files).encode()))
    with tempfile.NamedTemporaryFile('w') as key:
        key.write(KEY)
        key.flush()
        wrapped = openssl('pkeyutl', '-encrypt', '-pubin', '-inkey', key.name, '-pkeyopt', 'rsa_padding_mode:oaep',
                          '-pkeyopt', 'rsa_oaep_md:sha256', '-pkeyopt', 'rsa_mgf1_md:sha256', data=secrets)
    return b'TMSR1\n' + wrapped + hmac.new(secrets[32:64], locked, hashlib.sha256).digest() + locked


def write(name, data):
    path = os.path.join(FOLDER, name)
    with open(path + '.part', 'wb') as file:
        os.fchmod(file.fileno(), 0o600)
        file.write(data)
    os.replace(path + '.part', path)


def ask():
    try:
        os.remove(os.path.join(FOLDER, 'ask'))
    except FileNotFoundError:
        return
    write('box.txt', box_logs().encode())


def answers():
    try:
        with urllib.request.urlopen(f'{TMS}/api/server', timeout=20) as response:
            return response.status == 200
    except OSError:
        return False


def send_itself(settings, what):
    """TMS doesn't run: the report goes from here, or waits in TMS's outbox until it does."""
    code = str(random.SystemRandom().randint(1000, 9999))
    about = {'code': code, 'what': what, 'note': 'Sent by the box: TMS did not answer', 'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
    log = tail(os.path.join(os.path.dirname(FOLDER), 'logs/tms.log'), 1_000_000)
    files = {'about.json': json.dumps(about), 'tms.log': redact(log), 'box.log': redact(box_logs())}
    files = {name: text.replace(settings['id'], '[left out]') for name, text in files.items()}
    sealed = seal(files)
    request = urllib.request.Request(settings['mailbox'], data=sealed, method='POST', headers={
        'Content-Type': 'application/octet-stream', 'X-TMS-Report-Id': settings['id'], 'X-TMS-Report-Code': code, 'User-Agent': 'TMS'})
    try:
        with urllib.request.urlopen(request, timeout=120):
            print(f'Report {code} sent: {what}')
    except OSError as error:
        print(f'Report {code} waits: {error}')
        os.makedirs(os.path.join(FOLDER, 'outbox'), mode=0o700, exist_ok=True)
        write(f'outbox/{code}.tmsr', sealed)


def restarts(unit):
    try:
        return int(run('systemctl', 'show', unit, '-p', 'NRestarts', '--value'))
    except ValueError:
        return 0


def look(state, now, counts, answering):
    """What's wrong, if anything. state remembers the checks before: the restarts seen in the past hour, and since when
    TMS hasn't answered."""
    problem = None
    seen = state.setdefault('restarts', {})
    for unit, name in (('tms-tv', 'The TV app'), ('tms', 'TMS')):
        last = seen.get(unit, {'count': counts[unit], 'at': []})
        # systemd starts counting again when someone starts it by hand.
        new = max(0, counts[unit] - last['count'])
        at = [t for t in last['at'] if now - t < 3600] + [now] * min(new, 20)
        seen[unit] = {'count': counts[unit], 'at': at}
        if len(at) >= 3:
            problem = f'{name} keeps stopping'
    state['silent_since'] = None if answering else state.get('silent_since') or now
    if not answering and now - state['silent_since'] >= 14 * 60:
        problem = "TMS doesn't answer"
    if not problem or now - state.get('sent', 0) < DAY:
        return None
    state['sent'] = now
    return problem


def watch():
    try:
        with open(os.path.join(FOLDER, 'box.json')) as file:
            settings = json.load(file)
    except (OSError, ValueError):
        return
    # Tells TMS that a box is here to ask.
    write('box-here', b'')
    try:
        with open(STATE) as file:
            state = json.load(file)
    except (OSError, ValueError):
        state = {}
    answering = answers()
    # Right after a start, TMS may still be starting.
    if not answering and time.clock_gettime(time.CLOCK_BOOTTIME) < 600:
        return
    problem = look(state, time.time(), {unit: restarts(unit) for unit in ('tms-tv', 'tms')}, answering) if settings.get('on') and settings.get('by_itself', True) else None
    with open(STATE + '.part', 'w') as file:
        json.dump(state, file)
    os.replace(STATE + '.part', STATE)
    if problem and answering:
        write('wanted', problem.encode())
    elif problem:
        send_itself(settings, problem)


if __name__ == '__main__':
    {'ask': ask, 'watch': watch}[sys.argv[1]]()
