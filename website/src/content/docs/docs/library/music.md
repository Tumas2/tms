---
title: Music
description: Songs, albums, playlists and tidying a music library.
sidebar:
  order: 4
---

## Your files are the truth

A music folder needs no checking first: every song shows up straight away, with the info from the file's own tags.
Where tags are missing, the folders (`Artist/Album/01 Title`) and the file name fill in. When you edit a song in TMS,
the change is written back into the file.

- A file you move or rename is recognised as the same song, so its plays and playlists stay.
- Files browsers can't play, like WMA or ALAC, get a copy browsers can play, made in the background.

## Playing

- Shuffle, repeat and a queue. Where you are is kept on the server, so you can carry on from another device.
- Playlists can be your own, or shared with everyone at home. Drag to reorder, or save the queue as a playlist.
- Home shows **Your most played lately**, **Something random** and **Remixed by others**.

## Tidying up

In **Manage › Music**:

- **Missing info:** look up songs on MusicBrainz, or let AcoustID recognise them by how they sound. TMS only
  suggests: nothing changes until you pick **Use this**.
- **Same song?** finds the same song in two files, such as a better copy. You choose: keep one (its playlists and
  plays move over, the other file goes to the trash) or mark them as different.
- **Converting:** WMA files can't hold a cover. TMS can turn them into M4A (sounds the same, about as big) or FLAC
  (loses nothing, about four times as big). The old file goes to the trash for 7 days.

## For your own scripts

TMS has an API for jobs that run next to it, such as filling a playlist from a folder. Like the rest of TMS, it only
works on your home network.
