---
title: Updates
description: How TMS updates itself at night, and how to update by hand.
sidebar:
  order: 1
---

## By itself, at night

The updater next to TMS asks it every minute whether to update. Each night at the time you picked, TMS says yes,
unless someone is watching or listening. Then it waits until nothing has played for 10 minutes.

**Update now** in **Manage › Updates** updates right away.

## By hand

In the TMS folder:

```sh
docker compose pull
docker compose up -d
```

With Podman, use `podman compose` instead.
