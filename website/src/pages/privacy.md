---
layout: ../layouts/Text.astro
title: Privacy
description: What TMS keeps, what leaves your home, and what this website does.
---

## In short

- Your media, your profiles and what you watch stay on your own server.
- There's no account, no ads and no tracking. TMS doesn't report anything to us, unless you turn on
  [problem reports](#problem-reports).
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
| This website, tms.tums.se | Sending a [problem report](#problem-reports), only if you've turned that on | The report, encrypted, and your TMS's report ID |

With a TMDB key, new movies are looked up by themselves. You can turn that off in **Manage › Online info**. The other
lookups happen when you search, or for things you've already matched. While you choose a match, your browser loads the
small pictures straight from the service.

The other services have their own privacy policies.

## Problem reports

TMS can send a report to its maintainer, the person who makes TMS, when something goes wrong. **This is off** until you
turn it on in **Manage › Reports**.

- **When one is sent:** when someone in your home presses **Something's wrong?** or **Send a report now**. You also choose
  what TMS sends by itself:
  - never;
  - when it, or the TV app on a TMS box, keeps crashing or doesn't answer, normally at most once a day. This is the choice
    when you first turn reports on;
  - every day for a week, to follow a problem. Then it goes back to your choice before.
- **What's in it:** what you wrote, the logs from TMS, the app and the TMS box, errors, failed jobs, versions, and details
  about your hardware, drives, devices and home network. That can include the names of your movies, music, games, files,
  folders, devices and Wi-Fi.
- **What's left out:** TMS removes the passwords, keys and cookies it finds before sending. If you write something
  yourself, leave out anything private.
- **Who can read it:** only the maintainer. It's encrypted before it leaves your home, and neither this website nor one.com,
  which hosts it, can open it.
- **Who can send one:** only a TMS whose report ID the maintainer has added to a list. Reports from any other are refused,
  and not saved.
- **How long it's kept:** on this website, until the maintainer collects it. One that's never collected is deleted when the
  next report comes in after 30 days. The maintainer deletes collected reports after 30 days.
- **What else this website keeps:** the list of approved report IDs, and how many reports each TMS sent that day, because it
  takes at most 10 a day from each. The count has a short code made from the report ID, and nothing from the reports. It's
  replaced on the next day a report comes in.

[Something's wrong?](/docs/server/problem-reports/) in the docs explains how to use it.

## This website

This website has no cookies, no ads and no visitor statistics, and its fonts come from the site itself. It's hosted by
one.com, which may keep ordinary server logs, as web hosts do.

It also receives [problem reports](#problem-reports) from TMS servers where they're turned on.

Links to GitHub, including the app download, take you to GitHub, which has its own privacy policy.
