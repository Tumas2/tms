#!/bin/bash
# On a Pi test box (after setup.sh), as root: what the TMS app in TV mode needs. Run from the
# server: ssh <pi> bash -s < box/pi-netboot/pi-setup.sh
# then copy the app (native/linux/build-pi.sh) to /usr/local/bin/tms, tms-cec.sh to /usr/local/bin/tms-cec,
# tms-usb-mount.sh to /usr/local/bin/tms-usb-mount, 90-tms-usb.rules to /etc/udev/rules.d, and tms-tv.service and
# tms-cec.service to /etc/systemd/system; tms-keys.py to /usr/local/bin/tms-keys and tms-keys.service too.
# A box with its own TMS: box/podman/setup.sh runs TMS with Podman.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
# The web engine, cage (one app full screen), mpv, video plugins, fonts (CJK for game names).
apt-get install -y -qq --no-install-recommends libwebkit2gtk-4.1-0 libayatana-appindicator3-1 cage xwayland mpv wlr-randr mesa-vulkan-drivers \
  gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav gstreamer1.0-gl fonts-noto-core fonts-noto-cjk
# Sound: without a sound server each player takes the sound card for itself and the next one fails
# ("Unable to prepare device"). PipeWire shares it.
apt-get install -y -qq --no-install-recommends pipewire pipewire-pulse pipewire-alsa wireplumber gstreamer1.0-pipewire
systemctl --global enable pipewire.socket pipewire-pulse.socket wireplumber.service
# HDMI as the sound output (WirePlumber keeps the choice): run once the app is up, as the tms user:
#   wpctl set-default <the "(HDMI)" sink's number from wpctl status>; wpctl set-volume <it> 1.0
# Bluetooth is soft-blocked by default on Raspberry Pi OS; unblocked once, it stays so (systemd-rfkill).
rfkill unblock bluetooth
# Wi-Fi (the This box page connects it): Raspberry Pi OS keeps it off until a Wi-Fi country is set.
# WIFI_COUNTRY=SE by default.
raspi-config nonint do_wifi_country "${WIFI_COUNTRY:-SE}" 2>/dev/null || true
rfkill unblock wifi
# A TV box is always plugged in: Wi-Fi power saving only makes it unreachable now and then.
mkdir -p /etc/NetworkManager/conf.d
printf '[connection]\nwifi.powersave = 2\n' > /etc/NetworkManager/conf.d/90-tms-wifi-powersave.conf
# USB drives mount by themselves under /media (tms-usb-mount.sh, 90-tms-usb.rules), and the media
# folder setup makes its folders in (TMS_MEDIA_HOME, /srv/media) belongs to the tms user.
mkdir -p /srv/media && chown 1000:1000 /srv/media
[ -f /usr/local/bin/tms-usb-mount ] && [ -f /etc/udev/rules.d/90-tms-usb.rules ] && udevadm control --reload
# The TV's remote over HDMI-CEC (tms-cec.sh): cec-ctl and ir-keytable.
apt-get install -y -qq --no-install-recommends v4l-utils ir-keytable
# Remote buttons (tms-keys.py): python3, and the button names from linux-libc-dev.
apt-get install -y -qq --no-install-recommends python3 linux-libc-dev
# Keep the system log across restarts (journald trims it by itself), so problems can be looked into afterwards.
mkdir -p /etc/systemd/journald.conf.d /var/log/journal
printf '[Journal]\nStorage=persistent\n' > /etc/systemd/journald.conf.d/90-tms-persistent.conf
# The TV app starts with the Pi (after tms-tv.service is copied in).
systemctl set-default graphical.target
[ -f /etc/systemd/system/tms-tv.service ] && systemctl enable tms-tv
[ -f /etc/systemd/system/tms-cec.service ] && systemctl enable tms-cec
[ -f /etc/systemd/system/tms-keys.service ] && systemctl enable tms-keys
