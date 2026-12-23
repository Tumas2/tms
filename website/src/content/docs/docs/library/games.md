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

| Console | Browser | Android app | Windows and Linux app | TMS box |
| --- | --- | --- | --- | --- |
| Game Boy, Game Boy Color, Game Boy Advance | Yes | Yes | Yes | Yes |
| NES, Super Nintendo, Nintendo 64 | Yes | Yes | Yes | Yes |
| Master System, Mega Drive, Game Gear | Yes | Yes | Yes | Yes |
| Nintendo DS, PlayStation | Yes | Yes | Yes | Yes |
| PlayStation 2 | No | Yes, not on x86 phones | Yes | Yes |
| Nintendo Switch | No | No | No | Yes |

- In the browser, games run in [EmulatorJS](https://emulatorjs.org).
- The apps use real emulators: libretro cores, through LibretroDroid on Android and RetroArch on computers and the
  TMS box. Switch games play in Eden, on the box only.
- The apps get their emulators from your TMS server, so every device uses the same ones.

## What to expect

"Yes" above means the console *can* play there. How well it plays depends on your device, and in the browser on the
browser too.

- **Older consoles** (the Game Boys, NES, Super Nintendo, Master System, Mega Drive, Game Gear) run on almost
  anything, browsers included. Nintendo 64 usually does too.
- **Nintendo DS and PlayStation** need a bit more. If a game stutters in the browser, try the app: its emulators
  usually run faster.
- **PlayStation 2** needs a strong device: a recent phone, a good computer, or a TMS box built on a PC. A Raspberry Pi 4
  is probably not enough.
- **Switch** needs a TMS box built on a strong PC. It doesn't play on a Raspberry Pi.

## Emulators for the apps

There's nothing to set up. The first time an app needs an emulator, your TMS server downloads it and passes it on. After
that it's kept on the server.

:::note[A server without internet]
Download the files from the [emulators-2 release](https://github.com/Tumas2/tms/releases/tag/emulators-2) on another
computer, and put them in `data/emulators/emulators-2/` in your TMS folder, without unpacking them. TMS before 0.2.2
needs this too.
:::

## Saves

Saves are kept on the server, for each person:

- The game's own save (what a cartridge keeps) is the same on every device.
- Each device has 8 save-state slots, each with a picture of the moment.
- Saves are part of the nightly backups.

## Controllers

On a phone, touch controls show on the screen. With a controller, hold **Start** for a second, or press **Select +
Start**, to open TMS's game menu. Games can also be downloaded to the phone.

On the TMS box, these open the game menu:

- **On the remote:** Back, Delete, Home or Menu.
- **On a controller:** hold Start, press Select + Start, or press Home.

## Files you add yourself

TMS never comes with games, BIOS files or keys. For PlayStation 2 you need a BIOS from your own console, and for
Switch the keys from your own Switch. Add them in **Manage › Libraries**.
