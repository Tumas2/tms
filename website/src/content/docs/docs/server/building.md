---
title: Building from source
description: How TMS is made, and how to run it from the code.
sidebar:
  order: 6
---

TMS is free software under the [GNU AGPL v3.0](https://github.com/Tumas2/tms/blob/main/LICENSE). The code is on
[GitHub](https://github.com/Tumas2/tms).

## What it's made of

- **Server:** [Remix 3](https://remix.run) on Node 24, with SQLite, run in a container (`Containerfile`). Videos are
  prepared with ffmpeg and played with hls.js.
- **Apps:** [Tauri](https://tauri.app) (Rust) for Android, Linux and Windows, in `native/`. Android plays games with
  LibretroDroid, computers and the TMS box with RetroArch.
- **Website:** this site, in `website/`, built with Astro and Starlight.

## Running it

```sh
./dev.sh dev       # TMS in a container, reloading on changes, at http://localhost:4100
./dev.sh npm test  # the tests
```

`native/README.md` explains building the apps.

## Releases

A tag `v<version>` builds everything from the same code, with one version number:

- the server image for PCs and Raspberry Pis (`ghcr.io/tumas2/tms`, for amd64 and arm64),
- the apps for Android, Windows and Linux,
- the TV app for the TMS box.

It's all published together, and only if every build worked. Servers pick up the new image with their nightly update.
The steps are in [release.yml](https://github.com/Tumas2/tms/blob/main/.github/workflows/release.yml).
