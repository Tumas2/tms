---
title: Install TMS
description: Set up TMS with Podman in a few steps.
sidebar:
  order: 2
---

TMS runs in a container. We recommend [Podman](https://podman.io): it uses a lot less of the computer than Docker,
which matters on a small box like a Raspberry Pi. Prefer Docker? See [Install with Docker](/docs/getting-started/docker/).

## Setting it up

1. Make a folder for TMS, for example `~/tms`, and put
   [compose.yaml](https://github.com/Tumas2/tms/blob/main/compose.yaml) in it.
2. Open `compose.yaml` and change the lines marked **CHANGE**:
   - your time zone;
   - each media folder, with the same path on both sides, ending in `:ro` (leave out `:ro` for folders where TMS may
     delete files: see [Deleting and the trash](/docs/server/trash/));
   - a folder for backups, ideally on a different drive;
   - for the updater, use `/run/user/<your user id>/podman/podman.sock` instead of `/var/run/docker.sock` (the comment
     there shows where);
   - **Raspberry Pi 4:** remove the `#` in front of the `/dev/video11` line, so TMS can use the Pi's H.264 chip.
     Videos are then prepared about 5 times faster than on its processor.
3. Turn on Podman's socket, which the updater uses:
   ```sh
   systemctl --user enable --now podman.socket
   ```
4. In the TMS folder, start TMS:
   ```sh
   podman compose up -d
   ```
5. So TMS starts with the computer, even when you're not logged in:
   ```sh
   systemctl --user enable podman-restart.service
   sudo loginctl enable-linger $USER
   ```
6. Open `http://<the computer's address>:4100` in a browser.

A new TMS starts with a short **setup**: your time zone, your name, where your media goes and a few extras. It makes
the folders and libraries for you. Then go on with [the first steps](/docs/getting-started/first-steps/).

## Where things are kept

- Its data (database and pictures) is in the `data` folder next to `compose.yaml`.
- Prepared copies of your videos are kept next to each library, in a hidden `.tms-prepared` folder.

## The Android app

Download [tms.apk](https://github.com/Tumas2/tms/releases/download/app-latest/tms.apk) on your phone and open it. On
the same Wi-Fi, it finds TMS by itself.
