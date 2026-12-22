#!/bin/bash
# The TMS box with Podman instead of Docker, as root, from this folder:
#   sudo bash setup.sh
# Installs Podman, TMS as a systemd service (Quadlet, tms.container) and the updater (a timer). A box that ran Docker:
# its TMS image is moved over (no download), its Docker TMS stopped and Docker turned off (still installed, to go
# back). TMS's data stays where it is (/home/tms/tms/data).
set -euo pipefail
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive
apt-get install -y -qq --no-install-recommends podman >/dev/null
install -d /etc/containers/systemd /home/tms/tms/data /srv/media /srv/backups/tms
unit=$(cat tms.container)
# Devices the box hasn't got are left out (Podman won't start a container with a missing one).
for dev in /dev/dri /dev/video11; do [ -e "$dev" ] || unit=$(printf '%s\n' "$unit" | grep -v "^AddDevice=$dev$"); done
# The box's time zone by name: TMS suggests it in its setup (the file alone doesn't say the name).
zone=$(timedatectl show -p Timezone --value 2>/dev/null || true)
[ -n "$zone" ] && unit=$(printf '%s\n' "$unit" | sed "s#^Environment=PORT=4100.*#& TZ=$zone#")
printf '%s\n' "$unit" > /etc/containers/systemd/tms.container
install -m755 tms-update.sh /usr/local/bin/tms-update
install -m644 tms-update.service tms-update.timer /etc/systemd/system/
if command -v docker >/dev/null && systemctl is-active --quiet docker; then
  if ! podman image exists ghcr.io/tumas2/tms:latest && docker image inspect ghcr.io/tumas2/tms:latest >/dev/null 2>&1; then
    docker save ghcr.io/tumas2/tms:latest | podman load -q
  fi
  # The Docker TMS and its updater stop; Docker itself is turned off.
  for c in $(docker ps -q --filter name=tms-); do docker stop "$c" >/dev/null; docker update --restart=no "$c" >/dev/null; done
  systemctl disable --now docker.socket docker.service containerd.service >/dev/null 2>&1 || true
fi
systemctl daemon-reload
systemctl start tms.service
systemctl enable --now tms-update.timer >/dev/null
# The TV app on this box opens this TMS, also while it's still starting (it searched the network before, too early after a
# start), until another is picked on its "This box" page.
if [ ! -d /etc/systemd/system/tms-tv.service.d ]; then
  install -d /etc/systemd/system/tms-tv.service.d
  printf '[Service]\nEnvironment=TMS_DEFAULT_SERVER=http://localhost:4100\n' > /etc/systemd/system/tms-tv.service.d/own-tms.conf
  systemctl daemon-reload
fi
echo "TMS runs with Podman: systemctl status tms"
