---
title: Backups
description: What TMS backs up each night, how long it keeps backups, and restoring one.
sidebar:
  order: 2
---

## What is backed up

Each night after 03:00 (the server's time), TMS backs up what can't be made again:

- the database: titles, watch progress, podcasts, people, playlists, settings,
- the pictures,
- game saves.

Your media and the prepared copies are **not** backed up. The prepared copies can always be made again from the
originals, and your media is yours to keep safe.

## Where backups go

Choose a folder in **Manage › Backups**, ideally on a different drive from TMS's data. Without one, backups go in
TMS's own data folder. Press **Back up now** to check it works. If a backup fails, you get a warning.

Each backup is a folder named like `tms-backup-2026-10-13-0300`.

## How long they're kept

- everything from the last day,
- the newest of each of the last 7 days,
- one a week for 4 weeks,
- one a month for 12 months.

TMS only ever deletes backup folders it made itself.

## Restoring

Pick a backup in **Manage › Backups** and restore it. TMS first makes a backup of how things are now, so a restore can
be undone by restoring that one.

A backup made by a newer version of TMS can't be restored: update TMS first.
