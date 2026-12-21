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
| GitHub | Checking for a new TMS each night, and downloading it | An ordinary download |

With a TMDB key, new movies are looked up by themselves. You can turn that off in **Manage › Online info**. The other
lookups happen when you search, or for things you've already matched. While you choose a match, your browser loads the
small pictures straight from the service.

These services have their own privacy policies.

## This website

This website has no cookies and no ads, and its fonts come from the site itself.

We count how often each page is opened, on our own server, without any outside service. What's kept is only a total for
each day:

- the page, and whether it was opened on a phone, on a computer or by a bot,
- the name of the website people came from, like `github.com`, but not which page there.

We don't store your internet address or anything else about you, so the numbers can't be traced back to a person or show
that two visits were by the same one. The code is
[open for anyone to read](https://github.com/Tumas2/tms/blob/main/website/public/count.php).

The site is hosted by one.com, which may keep ordinary server logs, as web hosts do.

Links to GitHub, including the app download, take you to GitHub, which has its own privacy policy.
