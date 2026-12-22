---
layout: ../layouts/Text.astro
title: Questions and answers
description: The things people ask first about TMS.
---

## The basics

### What is TMS?

A media server for your home. You install it once on a computer that stays on, point it at your films, music and
other files, and then watch and listen from any screen in the house.

### What does it cost?

Nothing. TMS is free and open source, with no subscription and no account to make.

### Does it come with films, music or games?

No. TMS plays the files you already have. The one thing it downloads by itself is new episodes of podcasts you've
added.

### Is it finished?

TMS is a personal project that friends use too. It works well day to day, but expect rough edges.

## Setting it up

### What do I need?

A Linux computer that stays on, such as a mini PC, a NAS or a Raspberry Pi 4, and room for your media. See
[What you need](/docs/getting-started/requirements/).

### Do I need to be technical?

A little, for the install: you edit one text file and run a few commands. After that, everything happens in the
browser. The [install guide](/docs/getting-started/install/) goes through it step by step.

### Podman or Docker?

Both work. We recommend Podman because it uses less of the computer.

### How much disk space does it take?

Plan for about double your videos. TMS makes a copy of each one that plays well everywhere, and those copies take
about as much room as the originals.

### Does it change my files?

Not your videos: TMS works on copies. Music is different: when you edit a song's details in TMS, they're written into
the file, so other players see them too. Deleting files is off until you turn it on, and deleted files wait in the
[trash](/docs/server/trash/) for 7 days.

## Watching and listening

### Is there an iPhone app?

No. On an iPhone or iPad, use TMS in the browser. Downloading for offline use needs the [Android app or the Windows
and Linux app](/download/).

### Can I use it away from home?

Yes, with downloads: the apps copy what you pick to your phone or computer before you leave. TMS isn't made for
streaming over the internet.

### Can I open TMS to the internet?

Please don't. TMS has no passwords, so anyone who could reach it could use it. Leave its port closed in your router,
which is how routers come.

### Why are there no passwords?

TMS is for the people in your home. Everyone picks their profile, with their own progress and playlists. That keeps
things apart, but it isn't a lock: anyone on your home network can pick any profile.

### Why are some subtitles missing?

Subtitles on DVDs and Blu-rays are often pictures instead of text, and TMS doesn't support those yet. Text subtitles
work.

## Games

### Which consoles work?

13 of them, from the Game Boy to the Switch. How well they run depends on your device. See
[Games and emulators](/docs/library/games/).

### Where do I get games, BIOS files or keys?

From your own consoles and games. TMS never comes with them, and we can't help you find them.

## Something else?

### I found a problem, or have an idea

Tell us on [GitHub](https://github.com/Tumas2/tms/issues).
