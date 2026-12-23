---
title: Folders and new files
description: How TMS finds your files, and how you check them before they show up.
sidebar:
  order: 1
---

## Libraries

A library is a folder of one kind of media: movies, shows, anime, YouTube, podcasts, audiobooks, music or games. You
add them in **Manage › Libraries**, typing the folder's real path on the server (the same path as in
`compose.yaml`).

- You can have as many libraries as you like. Libraries of the same kind are shown together, so movies from five
  drives all show up under one **Movies**.
- A library's name only helps you tell folders apart in Manage.
- Folders can't be inside each other.
- Once TMS has something in it, the menu leaves out sections that are empty. **Manage › Libraries** has links to them.

If you move your media to another drive, you only point the library at its new folder. Everything else stays.

## Scanning

TMS looks for new files every 15 minutes by itself. **Scan for new files** in Manage › Libraries does it right away.
Files that are gone are marked missing, unless nothing at all is found. That usually means a drive isn't plugged in,
so nothing is lost.

## New files

Films, shows and other videos wait in **Manage › New files** until you check them. Nothing shows up in the rest of
TMS before that.

- TMS guesses each title from the file name. `Some.Show.S01E03.1080p.mkv` becomes *Some Show*, season 1, episode 3.
  `Heat (1995).mkv` becomes *Heat* from 1995.
- New movies are looked up online by themselves, if you've added a TMDB key. See
  [Online info and keys](/docs/library/online-info/).
- Shows learn the other names their files use, so later episodes land in the right show by themselves.
- Tick the files and press **Import selected**. They're then [prepared for streaming](/docs/library/how-media-is-prepared/).

Music and games skip this step: they show up straight away.
