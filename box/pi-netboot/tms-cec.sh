#!/bin/bash
# The TV's remote on the TV box, over HDMI-CEC. Installed as
# /usr/local/bin/tms-cec, run at start-up by tms-cec.service. Each HDMI port signs up as a player called "TMS";
# the kernel then turns the remote's presses into key presses (RC passthrough), and claims the slot again when
# the TV or the port changes. Samsung TVs only send the remote to the first player slot (Playback 1, logical
# address 4); a Chromecast that takes it first keeps the Pi from getting any presses.
for _ in $(seq 1 20); do
  ls /dev/cec* >/dev/null 2>&1 && break
  sleep 1
done
for dev in /dev/cec*; do
  cec-ctl -d "$dev" --playback --osd-name TMS >/dev/null || true
  # The port with a TV: tell it this is the picture to show, with its menu open.
  address=$(cec-ctl -d "$dev" | sed -n 's/.*Physical Address *: //p')
  if [ -n "$address" ] && [ "$address" != f.f.f.f ]; then
    cec-ctl -d "$dev" --to 0 --active-source "phys-addr=$address" >/dev/null || true
    cec-ctl -d "$dev" --to 0 --menu-status menu-state=activated >/dev/null || true
  fi
done
# The kernel's table gives OK as KEY_OK and Back as KEY_EXIT, which the web view doesn't know: Enter and Escape.
for rc in /sys/class/rc/rc*; do
  case "$(cat "$rc"/input*/name 2>/dev/null)" in
    vc4-hdmi*) ir-keytable -s "$(basename "$rc")" -k 0x0000=KEY_ENTER,0x000d=KEY_ESC >/dev/null || true ;;
  esac
done
