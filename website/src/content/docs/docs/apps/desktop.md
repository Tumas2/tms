---
title: The Windows and Linux app
description: "The TMS app on a computer: downloads, drives and games."
sidebar:
  order: 3
---

The desktop app works like the Android app: it finds TMS by itself, and you can download films, music, books and
games to watch and play away from home.

## Getting it

The app needs a TMS server at home. Pick the file for your computer:

| For | File |
| --- | --- |
| Windows 10 or 11, 64-bit | [TMS-windows-setup.exe](https://github.com/Tumas2/tms/releases/latest/download/TMS-windows-setup.exe) |
| Any Linux PC | [TMS-linux.AppImage](https://github.com/Tumas2/tms/releases/latest/download/TMS-linux.AppImage) |
| Debian and Ubuntu | [TMS-linux.deb](https://github.com/Tumas2/tms/releases/latest/download/TMS-linux.deb) |
| Fedora | [TMS-linux.rpm](https://github.com/Tumas2/tms/releases/latest/download/TMS-linux.rpm) |

The Linux files are for 64-bit PCs (x86-64), on a system about as new as Ubuntu 22.04. There's no Linux app for ARM
computers. A Mac app is planned for later.

- **Windows** warns that it doesn't know the app, because it isn't signed with a paid certificate. Choose **More
  info**, then **Run anyway**.
- **AppImage:** mark it as runnable (`chmod +x TMS-linux.AppImage`), then open it.
- **Debian and Ubuntu:** `sudo apt install ./TMS-linux.deb`
- **Fedora:** `sudo dnf install ./TMS-linux.rpm`

## Updates

On Windows, and with the AppImage, the app shows a banner with an **Update** button when there's a new version. With
the `.deb` and `.rpm`, it shows a link to the new version instead.

## Where downloads go

On the **This computer** page you choose a drive for each kind of download: videos, books and podcasts, games, and
emulators. Each goes in a `TMS` folder on that drive. Changing it moves what's already there. If the chosen drive
isn't connected, new downloads go to the app's own folder.

## Games

Games play in [RetroArch](https://www.retroarch.com) with the same emulators as the other apps, so save states work
on every device.

- On Windows, the game shows inside the TMS window. A setting puts it in a window of its own instead.
- With a controller, hold **Start** for a second, or press **Select + Start**, to open TMS's game menu.
