# TMS

A media server for your home: movies, shows, anime, music, audiobooks, podcasts, YouTube videos and games, in one
place, for everyone on your home network. Runs on a mini PC, a NAS or a Raspberry Pi.

TMS is a personal project that grew into something friends use too. It works well day to day, but expect rough edges.
It's meant to be reached from your home network only, not from the internet.

## What it does

- **Watch and listen** in a browser, on Android (an app with downloads for when you're away), on a computer, or on the
  TV with a Raspberry Pi as a TV box (remote, controller or keyboard).
- **Prepares videos for streaming** once, in the background, on the graphics chip where there is one. Optional 720p
  copies, and SDR copies of HDR films for devices that can't play HDR smoothly.
- **Finds the details online** (TMDB, AniList, IGDB, AcoustID): titles, pictures, people, genres.
- **Music** with albums, artists, playlists and a queue; **audiobooks** with chapters; **podcasts** that download new
  episodes by themselves; **YouTube** videos with their channels and playlists.
- **Games:** retro games in the browser, or with real emulators in the apps and on the TV box, with saves kept on the
  server.
- **Picks up where you left off** on any device, and shows what's playing elsewhere in your home.
- **Profiles** for everyone at home, **nightly backups**, **updates** at night, and **export and import** by USB drive
  to fill another TMS (a friend's box, a summer house).

## Getting started

See [INSTALL.md](INSTALL.md). In short: put [compose.yaml](compose.yaml) in a folder, set your media folders and time
zone in it, run `docker compose up -d` (or Podman), and open `http://<the computer's address>:4100`. A short setup
does the rest.

## Building it yourself

TMS is a [Remix 3](https://remix.run) app on Node 24 with SQLite, run in a container (`Containerfile`). The apps
(`native/`) are built with [Tauri](https://tauri.app) (Rust) for Android, Linux and Windows. For development:

```sh
./dev.sh dev      # TMS in a container, reloading on changes, at http://localhost:4100
./dev.sh npm test # the tests
```

A release has one version number for everything (`version` in `package.json`). A pushed tag `v<version>` makes GitHub Actions build the
container image (ghcr.io/tumas2/tms) and the apps for Android, Windows, Linux and the Raspberry Pi, and publish them together; see
`.github/workflows/release.yml`.

## License

TMS is free software under the [GNU Affero General Public License v3.0](LICENSE): you may use, change and share it,
and if you share it or run a changed version for others, you give them the source code under the same license.
