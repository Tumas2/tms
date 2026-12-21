---
title: Install TMS
description: Set up TMS with Docker Compose in a few steps.
sidebar:
  order: 2
---

1. Make a folder for TMS, for example `~/tms`, and put
   [compose.yaml](https://github.com/Tumas2/tms/blob/main/compose.yaml) in it.
2. Open `compose.yaml` and change the lines marked **CHANGE**:
   - your time zone;
   - each media folder, with the same path on both sides, ending in `:ro` (leave out `:ro` for folders where TMS may
     delete files: see Manage › Libraries);
   - a folder for backups, ideally on a different drive;
   - **Raspberry Pi 4:** remove the `#` in front of the `/dev/video11` line, so TMS can use the Pi's H.264 chip.
     Videos are then prepared about 5 times faster than on its processor.
3. In that folder, run:
   ```sh
   docker compose up -d
   ```
4. Open `http://<the computer's address>:4100` in a browser.

A new TMS starts with a short **setup**: your time zone, your name, where your media goes and a few extras. It makes
the folders and libraries for you. Then go on with [the first steps](/docs/getting-started/first-steps/).

:::tip[Using Podman?]
See [Install with Podman](/docs/getting-started/podman/) for the few things that are different.
:::

## Where things are kept

- TMS starts by itself with the computer.
- Its data (database and pictures) is in the `data` folder next to `compose.yaml`.
- Prepared copies of your videos are kept next to each library, in a hidden `.tms-prepared` folder.

## The Android app

Download [tms.apk](https://github.com/Tumas2/tms/releases/download/app-latest/tms.apk) on your phone and open it. On
the same Wi-Fi, it finds TMS by itself.
