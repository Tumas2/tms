#!/bin/sh
# The TMS box's updater with Podman: run every minute by tms-update.timer. Asks TMS whether it's time to
# update (its nightly hour, Manage › Updates); when it is, downloads the newest TMS and restarts it with it (nothing
# newer: nothing happens). A private image needs a login (podman login ghcr.io) in
# /etc/containers/auth.json or root's own.
if wget -qO- --post-data= http://localhost:4100/api/update 2>/dev/null | grep -q '"due":true'; then
  echo "updating TMS"
  before=$(podman image inspect --format '{{.Id}}' ghcr.io/tumas2/tms:latest 2>/dev/null)
  podman pull -q ghcr.io/tumas2/tms:latest >/dev/null || exit 1
  after=$(podman image inspect --format '{{.Id}}' ghcr.io/tumas2/tms:latest 2>/dev/null)
  if [ "$before" != "$after" ]; then
    systemctl restart tms
    podman image prune -f >/dev/null
  fi
  # A box with the TV app: that one too.
  if [ -f /etc/systemd/system/tms-tv-update.service ]; then systemctl start --no-block tms-tv-update; fi
fi
