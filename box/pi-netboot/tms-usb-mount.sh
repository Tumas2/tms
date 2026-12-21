#!/bin/sh
# USB drives on the TMS box mount by themselves under /media/<name>, so TMS sees them
# (compose.yaml shares /media with rslave, so drives plugged in later show up inside too). Raspberry Pi OS Lite
# has no desktop to do it. Installed as /usr/local/bin/tms-usb-mount; run by 90-tms-usb.rules (udev) with the
# partition's name (sda1). systemd-mount ties the mount to the device, so pulling the drive out unmounts it.
dev="/dev/$1"
eval "$(blkid -o export "$dev")"
[ -n "$TYPE" ] || exit 0
# The drive's label, else its id; no slashes.
name=$(printf '%s' "${LABEL:-${UUID:-$1}}" | tr '/' '-')
case "$TYPE" in
  # Without owners of their own: the tms user's, so the box's apps can write too.
  vfat|exfat) set -- -o uid=1000,gid=1000,umask=002 -t "$TYPE" ;;
  ntfs) set -- -o uid=1000,gid=1000,umask=002 -t ntfs3 ;;
  *) set -- -t "$TYPE" ;;
esac
exec systemd-mount --no-block --collect "$@" "$dev" "/media/$name"
