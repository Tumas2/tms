#!/bin/bash
# Packs the Raspberry Pi's TV app (native/linux/build-pi.sh) with the box's scripts, services and rules, as
# tms-tv-update.sh installs them. Usage: box/pack-tv.sh <the tms program> <output.tar.gz>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work"/{bin,systemd,udev}
install -m755 "$1" "$work/tms"
install -m755 "$here/tms-tv-update.sh" "$work/bin/tms-tv-update"
install -m755 "$here/tms-keys.py" "$work/bin/tms-keys"
install -m755 "$here/tms-report.py" "$work/bin/tms-report"
install -m755 "$here/podman/tms-update.sh" "$work/bin/tms-update"
for name in tms-cec tms-usb-mount; do install -m755 "$here/pi-netboot/$name.sh" "$work/bin/$name"; done
install -m644 "$here"/tms-tv-update.{service,timer} "$here"/pi-netboot/*.{service,path,timer} "$work/systemd/"
install -m644 "$here"/pi-netboot/*.rules "$work/udev/"
tar czf "$2" -C "$work" .
