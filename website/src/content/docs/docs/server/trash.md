---
title: Deleting and the trash
description: How deleting files works, and getting them back.
sidebar:
  order: 3
---

TMS never deletes your files unless you let it.

## Turning it on

Deleting is off for every library until you allow it in **Manage › Libraries**. TMS checks that it can write in the
folder first. In `compose.yaml`, that folder must be shared without `:ro` at the end.

## The trash

- Deleting is done by hand, after a page that asks you to confirm.
- A deleted file moves to its library's trash, a hidden `.tms-trash` folder on the same drive. So it's instant, and
  takes no extra room.
- **Undo** moves it back.
- After 7 days, or with **Empty trash** in **Manage › Trash**, it's deleted for good.
