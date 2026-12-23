#!/bin/bash
# The TV app on a TMS box (Raspberry Pi): installs the newest released one, and the box's own scripts with it. As root:
#   tms-tv-update          at night (tms-tv-update.timer) and after TMS updated itself (tms-update): waits while something plays
#   tms-tv-update --now    right away; also the first time (pi-setup.sh)
# Only a file signed with TMS's key is installed. If the new app doesn't stay up, the one before comes back, and that
# version isn't tried again.
set -euo pipefail

releases=${TMS_RELEASES:-https://github.com/Tumas2/tms/releases}
file=TMS-tv-raspberry-pi.tar.gz
state=/var/lib/tms-tv
# The key desktop apps check their updates with too (native/src-tauri/tauri.conf.json, pubkey).
key=RWTYO6ofymHsWVmKC83SSZFyWsirqgyxWAkQTmU2v7dPnWFbOsJ3QuNd

mkdir -p "$state"
have=$(cat "$state/version" 2>/dev/null || echo 0)
# .../releases/latest leads to .../releases/tag/v0.2.1
new=$(curl -fsSL --retry 3 -o /dev/null -w '%{url_effective}' "$releases/latest")
new=${new##*/v}
[[ $new =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 0
[ "$new" != "$have" ] && [ "$(printf '%s\n%s\n' "$have" "$new" | sort -V | tail -1)" = "$new" ] || exit 0
if [ "${1:-}" != --now ]; then
  grep -qxF "$new" "$state/bad" 2>/dev/null && exit 0
  # Something makes sound: a film, music or a game. The timer comes again.
  if grep -qs RUNNING /proc/asound/card*/pcm*p/sub*/status; then exit 0; fi
fi

echo "TV app: $have -> $new"
work=$(mktemp -d /var/tmp/tms-tv.XXXXXX)
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/$file" "$releases/download/v$new/$file"
curl -fsSL --retry 3 -o "$work/sig" "$releases/download/v$new/$file.sig"

# The signature is minisign's (Ed25519 over the file's BLAKE2b hash), as Tauri writes it: base64 of a small text. Its last
# line signs the comment, which says the version, so an old release can't be passed off as a new one.
check() {
  base64 -d "$work/sig" > "$work/minisig"
  { printf '\x30\x2a\x30\x05\x06\x03\x2b\x65\x70\x03\x21\x00'; printf '%s' "$key" | base64 -d | tail -c 32; } > "$work/key.der"
  sed -n 2p "$work/minisig" | base64 -d > "$work/signature"
  [ "$(head -c 2 "$work/signature")" = ED ] || return 1
  tail -c 64 "$work/signature" > "$work/file.sig"
  openssl dgst -blake2b512 -binary "$work/$file" > "$work/hash"
  verify() { openssl pkeyutl -verify -pubin -keyform DER -inkey "$work/key.der" -rawin -in "$1" -sigfile "$2" >/dev/null 2>&1; }
  verify "$work/hash" "$work/file.sig" || return 1
  comment=$(sed -n 3p "$work/minisig"); comment=${comment#trusted comment: }
  { cat "$work/file.sig"; printf '%s' "$comment"; } > "$work/signed-comment"
  sed -n 4p "$work/minisig" | base64 -d > "$work/comment.sig"
  verify "$work/signed-comment" "$work/comment.sig" || return 1
  printf '%s\n' "$comment" | tr '\t' '\n' | grep -qxF "version:$new"
}
check || { echo "TV app $new: the signature isn't right, not installed" >&2; exit 1; }

mkdir "$work/new"
tar xzf "$work/$file" -C "$work/new" --no-same-owner
bin=/usr/local/bin
[ -f "$bin/tms" ] && cp -p "$bin/tms" "$state/tms.previous"
install -m755 "$work/new/tms" "$bin/tms"

# The new app stays up for a while: cage and the app run, and systemd didn't have to start them again.
stays() {
  systemctl restart tms-tv
  sleep 10
  local before; before=$(systemctl show tms-tv -p MainPID --value)
  sleep 30
  systemctl is-active --quiet tms-tv && [ "$before" != 0 ] && [ "$before" = "$(systemctl show tms-tv -p MainPID --value)" ] && pgrep -x tms >/dev/null
}
if systemctl is-active --quiet tms-tv && ! stays; then
  echo "TV app $new doesn't stay up: back to $have" >&2
  echo "$new" >> "$state/bad"
  [ -f "$state/tms.previous" ] && install -m755 "$state/tms.previous" "$bin/tms"
  systemctl restart tms-tv
  exit 1
fi

# The box's scripts. Services and rules only when they're missing: a box may have its own changes.
keys_changed=
for script in "$work"/new/bin/*; do
  name=$(basename "$script")
  cmp -s "$script" "$bin/$name" && continue
  # The updater for TMS itself comes with box/podman/setup.sh.
  [ "$name" = tms-update ] && [ ! -f "$bin/$name" ] && continue
  install -m755 "$script" "$bin/$name"
  [ "$name" = tms-keys ] && keys_changed=1
done
for unit in "$work"/new/systemd/*; do
  [ -f "/etc/systemd/system/$(basename "$unit")" ] || install -m644 "$unit" /etc/systemd/system/
done
for rule in "$work"/new/udev/*; do
  [ -f "/etc/udev/rules.d/$(basename "$rule")" ] || install -m644 "$rule" /etc/udev/rules.d/
done
systemctl daemon-reload
udevadm control --reload || true
# Only when it runs already: the first time, pi-setup.sh starts it later.
if [ -n "$keys_changed" ]; then systemctl try-restart tms-keys || true; fi
systemctl enable --quiet --now tms-tv-update.timer
# Reports about problems (tms-report): only useful on a box with its own TMS, harmless elsewhere.
if [ -f /etc/systemd/system/tms-report.timer ]; then systemctl enable --quiet --now tms-report.timer tms-report-ask.path; fi
echo "$new" > "$state/version"
echo "TV app $new is in"
