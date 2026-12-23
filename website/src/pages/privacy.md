---
layout: ../layouts/Text.astro
title: Privacy
description: What TMS keeps, what leaves your home, and what this website does.
---

## In short

- Your media, your profiles and what you watch stay on your own server.
- There's no account, no ads and no tracking. TMS doesn't report anything to us.
- TMS does ask some services on the internet for things like posters and podcast episodes. They're all listed below.

## What stays at home

Everything TMS knows is in its `data` folder on your server: your library, profiles, watch progress, playlists and
game saves. Backups go in the folder you choose. Downloads stay on the device you made them on.

TMS uses a cookie in your browser to remember which profile you picked.

There are no passwords, so anyone on your home network can open TMS and pick any profile.

## What leaves your home

Like any website, each of these services sees your home's internet address when it's asked for something.

| Service | When | What it gets |
| --- | --- | --- |
| [TMDB](https://www.themoviedb.org) | Looking up movies and shows, once you've added a key | The title, and your key |
| [AniList](https://anilist.co) | Looking up anime | The title |
| [IGDB](https://www.igdb.com) and Twitch | Looking up games, once you've added a key | The title, and your key |
| [MusicBrainz](https://musicbrainz.org) and the Cover Art Archive | Looking up songs, albums and covers | The song, album or artist |
| [AcoustID](https://acoustid.org) | Recognising songs by sound, once you've added a key | The song's sound fingerprint and length, and your key |
| Apple's podcast directory | Searching for a podcast | What you searched for |
| Each podcast's own host | Checking for episodes, downloading them and showing the podcast's picture | An ordinary request, as from any podcast app |
| [EmulatorJS](https://emulatorjs.org) | Playing a game in the browser | A request for the emulator, not the game |
| libretro | The Windows and Linux app fetching RetroArch, if your server doesn't have it | An ordinary download |
| GitHub | The server, the apps and the TV box checking for a new version, and downloading it. The server also fetches the apps' emulators there, the first time each is needed | An ordinary download |

With a TMDB key, new movies are looked up by themselves. You can turn that off in **Manage › Online info**. The other
lookups happen when you search, or for things you've already matched. While you choose a match, your browser loads the
small pictures straight from the service.

These services have their own privacy policies.

## This website

This website has no cookies, no ads and no visitor statistics, and its fonts come from the site itself. It's hosted by
one.com, which may keep ordinary server logs, as web hosts do.

Links to GitHub, including the app download, take you to GitHub, which has its own privacy policy.
