#!/bin/bash
# Makes a Raspberry Pi with Raspberry Pi OS Lite (64-bit) a TMS box, as root: what the TMS app in TV mode needs, and the app
# itself with the box's scripts and services (box/tms-tv-update.sh, from the newest release; it keeps itself up to date).
# The Pi's user must be called tms. Over the network: ssh <pi> sudo bash -s < box/pi-netboot/pi-setup.sh
# A box with its own TMS: box/podman/setup.sh runs TMS with Podman.
set -euo pipefail
id tms >/dev/null 2>&1 || { echo "The Pi's user must be called tms (set it in Raspberry Pi Imager)" >&2; exit 1; }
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
rfkill unblock bluetooth || true
# Wi-Fi (the This box page connects it): Raspberry Pi OS keeps it off until a Wi-Fi country is set.
# WIFI_COUNTRY=SE by default.
raspi-config nonint do_wifi_country "${WIFI_COUNTRY:-SE}" 2>/dev/null || true
rfkill unblock wifi || true
# A TV box is always plugged in: Wi-Fi power saving only makes it unreachable now and then.
mkdir -p /etc/NetworkManager/conf.d
printf '[connection]\nwifi.powersave = 2\n' > /etc/NetworkManager/conf.d/90-tms-wifi-powersave.conf
# USB drives mount by themselves under /media (tms-usb-mount.sh, 90-tms-usb.rules), and the media
# folder setup makes its folders in (TMS_MEDIA_HOME, /srv/media) belongs to the tms user.
mkdir -p /srv/media && chown 1000:1000 /srv/media
# The TV's remote over HDMI-CEC (tms-cec.sh): cec-ctl and ir-keytable.
apt-get install -y -qq --no-install-recommends v4l-utils ir-keytable
# Remote buttons (tms-keys.py): python3, and the button names from linux-libc-dev.
apt-get install -y -qq --no-install-recommends python3 linux-libc-dev
# Keep the system log across restarts (journald trims it by itself), so problems can be looked into afterwards.
mkdir -p /etc/systemd/journald.conf.d /var/log/journal
printf '[Journal]\nStorage=persistent\n' > /etc/systemd/journald.conf.d/90-tms-persistent.conf
# The app, and the box's scripts, services and rules.
apt-get install -y -qq --no-install-recommends curl openssl
curl -fsSL -o /usr/local/bin/tms-tv-update https://raw.githubusercontent.com/Tumas2/tms/main/box/tms-tv-update.sh
chmod 755 /usr/local/bin/tms-tv-update
tms-tv-update --now
# The TV app's folder, the user's own: the remote buttons start first, as root.
runuser -u tms -- mkdir -p /home/tms/.local/share/se.tums.tms/keys
# It starts with the Pi.
systemctl set-default graphical.target
systemctl enable tms-tv tms-cec tms-keys
echo "Done. Restart the Pi: sudo reboot"
