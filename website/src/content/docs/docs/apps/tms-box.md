---
title: The TMS box
description: Turn a Raspberry Pi 4 into a TV box, and the server too.
sidebar:
  order: 5
---

A Raspberry Pi 4 with Raspberry Pi OS Lite (64-bit) can be both the TMS server and the TV box. It works with your TV
remote over HDMI-CEC, and USB drives mount by themselves.

1. As root, run `box/pi-netboot/pi-setup.sh` from the
   [TMS repository](https://github.com/Tumas2/tms). It installs the TV app's packages, the remote over HDMI-CEC, USB
   drives that mount by themselves, and the remote's buttons.
2. Build the TV app with `native/linux/build-pi.sh` and copy it to `/usr/local/bin/tms`. Copy the service files from
   `box/pi-netboot/` to `/etc/systemd/system` and enable them.
3. Run TMS on the box with Podman: `sudo bash box/podman/setup.sh`. This sets up TMS as a service, and the nightly
   updater.

