---
title: Warnings and logs
description: The warnings TMS gives before things go wrong, and where its log is.
sidebar:
  order: 5
---

## Warnings

Every 30 minutes, TMS checks for problems and tells you in the notifications bell, with a link to where it's fixed:

- **A drive almost full:** less than 2 GB free, or less than 5% of the drive.
- **A media folder that's gone,** often an unplugged drive.
- **A failed backup.**
- **An online-info key that stopped working,** for TMDB or IGDB.

While a problem lasts, you're reminded at most once a day. If it goes away and comes back, you're told again right
away.

## The log

TMS keeps its own log in its data folder, at `data/logs/tms.log`. It holds TMS's messages, warnings and errors, plus
requests that failed or took 3 seconds or more. It's kept across updates.
When it reaches 10 MB it becomes `tms.old.log` and a new one starts, so the two take about 20 MB at most.

If TMS's maintainer looks after your TMS, it can send them the logs: see [Something's wrong?](/docs/server/problem-reports/).
