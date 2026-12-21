---
title: Games and emulators
description: Which consoles play where, saves, and the files you add yourself.
sidebar:
  order: 7
---

## Adding games

In a games library, each folder is for one console, set in Manage. Folders named after a console, like `snes` or
`playstation`, are recognised by themselves. New games show up by themselves:

- Packed games (zip, 7z, RAR) work as they are.
- Versions of a game from different regions ("USA", "Europe") become one game.
- For PC and Switch, a folder is one game, and update folders join their game.

Details and covers come from IGDB. See [Online info and keys](/docs/library/online-info/).

## Where each console plays

| Console | Browser | Apps (phone, computer, TV box) |
| --- | --- | --- |
| Game Boy, Game Boy Color, Game Boy Advance | Yes | Yes |
| Nintendo DS | Yes | Yes |
| NES, Super Nintendo, Nintendo 64 | Yes | Yes |
| Master System, Mega Drive, Game Gear | Yes | Yes |
| PlayStation | Yes | Yes |
| PlayStation 2 | No | Yes (not on x86 Android) |
| Nintendo Switch | No | TMS box only |

3DS, GameCube, Wii, Saturn, Dreamcast, PSP and PC games are recognised and listed, but don't play yet.

- In the browser, games run in [EmulatorJS](https://emulatorjs.org).
- The apps use real emulators: libretro cores, through LibretroDroid on Android and RetroArch on computers and the
  TMS box. Switch games play in Eden on the box.
- TMS hands the same emulators to every app, so a device needs no internet for them.

## Saves

Saves are kept on the server, for each person:

- The game's own save (what a cartridge keeps) is the same on every device.
- Each device has 8 save-state slots, each with a picture of the moment.
- Saves are part of the nightly backups.

## Controllers

On a phone, touch controls show on the screen. With a controller, hold **Start** for a second, or press **Select +
Start**, to open TMS's game menu. Games can also be downloaded to the phone.

## Files you add yourself

TMS never comes with games, BIOS files or keys. For PlayStation 2 you need a BIOS from your own console, and for
Switch the keys from your own Switch. Add them in **Manage › Libraries**.
