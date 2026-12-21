#!/bin/bash
# Run the app in development mode inside a Podman container.
# Code is mounted from this folder; media is mounted read-only; app data lives outside the container.
set -euo pipefail
cd "$(dirname "$0")"

# This computer's own settings (DATA_DIR, MEDIA_DIRS, BACKUP_DIRS, DRIVES_DIR), if any: .dev.env next to this file
# (not in git). The defaults below are used for anything it doesn't set.
[ -f .dev.env ] && . ./.dev.env

DATA_DIR=${TMS_HOST_DATA_DIR:-${DATA_DIR:-$PWD/tmp/data}}
PORT=${PORT:-4100}
# Where USB drives appear (udisks mounts them in /run/media/<user>).
DRIVES_DIR=${DRIVES_DIR:-/run/media/$USER}

# Folders the app may read media from. Each is shared at the same path inside the container,
# so library folders are typed in as their real path (e.g. /srv/media/movies).
# USB drives plugged in later show up by themselves (rslave); TMS_DRIVES tells TMS where they appear (export and import).
# They're shared writable, so TMS can delete files to its trash, but it only does that in libraries
# where Manage › Libraries allows deleting (off for every library until turned on), after a confirm
# page.
[ -n "${MEDIA_DIRS+x}" ] || MEDIA_DIRS=(
    /srv/media
    /mnt
    "$DRIVES_DIR"
)

# Folders backups may be written to (Manage › Backups), shared writable at the same path.
# Ideally on a different drive from the data.
[ -n "${BACKUP_DIRS+x}" ] || BACKUP_DIRS=(
    "$HOME/tms-backups"
)

# The server's time zone, so nightly backups run at night here (the container is UTC otherwise).
TIME_ZONE=$(timedatectl show -p Timezone --value 2>/dev/null || echo UTC)

mkdir -p "$DATA_DIR" "${BACKUP_DIRS[@]}"
podman build -q --target base -t tms-dev . >/dev/null

MEDIA_ARGS=()
for dir in "${MEDIA_DIRS[@]}"; do
    if [ -d "$dir" ]; then
        # rslave: drives mounted under it later (USB drives in /run/media/<user>) show up inside too.
        MEDIA_ARGS+=(-v "$dir:$dir:rslave")
    else
        echo "Skipping media folder $dir: not found" >&2
    fi
done

for dir in "${BACKUP_DIRS[@]}"; do
    MEDIA_ARGS+=(-v "$dir:$dir")
done

run() {
    # label=disable: avoids relabeling the media folders for SELinux.
    podman run --rm --userns=keep-id --security-opt label=disable --device /dev/dri \
        -v "$PWD":/app -v "$DATA_DIR":/data "${MEDIA_ARGS[@]}" \
        -e TMS_DATA_DIR=/data -e TZ="$TIME_ZONE" -e TMS_DRIVES="$DRIVES_DIR" \
        -e PORT="$PORT" "$@"
}

# Started by systemd when autostart is on (see "autostart" below), so it comes back after a reboot.
UNIT=tms-dev.service
autostart_on() { systemctl --user is-enabled --quiet "$UNIT" 2>/dev/null; }

serve() {
    podman rm -f tms-dev >/dev/null 2>&1 || true
    # Host network: lets the server announce itself on the LAN (mDNS) for the apps.
    run --name tms-dev --network=host -e TMS_ANNOUNCE=1 tms-dev npm run dev
}

case "${1:-dev}" in
    install) run $( [ -t 0 ] && echo -it ) tms-dev npm install ;;
    dev)     if autostart_on; then
                 systemctl --user restart "$UNIT"
             else
                 podman rm -f tms-dev >/dev/null 2>&1 || true
                 run -d --name tms-dev --network=host -e TMS_ANNOUNCE=1 tms-dev npm run dev
             fi
             echo "Running on http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT (logs: podman logs -f tms-dev)" ;;
    # In the foreground, for systemd.
    serve)   serve ;;
    stop)    if autostart_on; then systemctl --user stop "$UNIT"; else podman rm -f tms-dev; fi ;;
    # Starts the development server with the computer, and restarts it if it stops.
    autostart)
             mkdir -p ~/.config/systemd/user
             cat > ~/.config/systemd/user/$UNIT <<UNIT_FILE
[Unit]
Description=TMS development server ($PWD)

[Service]
ExecStart=$PWD/dev.sh serve
ExecStop=/usr/bin/podman stop -t 10 tms-dev
Restart=always
RestartSec=10
TimeoutStartSec=600

[Install]
WantedBy=default.target
UNIT_FILE
             systemctl --user daemon-reload
             systemctl --user enable --now "$UNIT"
             # Without this, user services only run while the user is logged in.
             loginctl show-user "$USER" -p Linger | grep -q yes || sudo loginctl enable-linger "$USER"
             echo "Starts with the computer now (systemctl --user status $UNIT)" ;;
    *)       run $( [ -t 0 ] && echo -it ) tms-dev "$@" ;;
esac
