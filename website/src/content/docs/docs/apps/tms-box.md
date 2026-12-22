---
title: The TMS box
description: Turn a Raspberry Pi 4 into a TV box, and the server too.
sidebar:
  order: 5
---

A Raspberry Pi 4 can be the TV box, and the TMS server too. It works with your TV remote over HDMI-CEC, and USB drives
mount by themselves.

## Setting it up

1. With [Raspberry Pi Imager](https://www.raspberrypi.com/software/), put **Raspberry Pi OS Lite (64-bit)** on the
   memory card, the version based on Debian 13. In the settings, call the user `tms`. The setup only works with that
   name.
2. Start the Pi, log in, and get TMS's files:
   ```sh
   sudo apt install -y git
   git clone https://github.com/Tumas2/tms tms-setup
   cd tms-setup
   ```
   Keep the name `tms-setup`: TMS keeps its own data in a folder called `tms`.
3. Install the TV app and everything it needs:
   ```sh
   sudo bash box/pi-netboot/pi-setup.sh
   ```
   This also sets up the TV remote, USB drives and the remote's buttons.
4. To run the server on the same Pi, also run:
   ```sh
   sudo bash box/podman/setup.sh
   ```
   This sets up TMS with Podman, and its nightly updater. Skip it if your server is another computer.
5. Restart the Pi:
   ```sh
   sudo reboot
   ```

When it all works, you can delete the `tms-setup` folder. Leave the `tms` folder alone: that's where TMS keeps its data.

:::note
The setup turns on Wi-Fi with Sweden as the country. If you live somewhere else, put your country's code in step 3, for
example `sudo WIFI_COUNTRY=GB bash box/pi-netboot/pi-setup.sh`.
:::

## Updates

The TV app updates itself at night, when nothing is playing.
