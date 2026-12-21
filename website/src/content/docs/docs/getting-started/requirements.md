---
title: What you need
description: The computer, the drive and the software TMS needs.
sidebar:
  order: 1
---

## A computer that stays on

TMS runs on a Linux computer that is always on, at home:

- a mini PC,
- a NAS,
- or a Raspberry Pi 4 (64-bit). This is tried and tested. A Raspberry Pi 5 should work too, but hasn't been tested
  yet.

On a Raspberry Pi:

- Use a good memory card (A1 or A2, from a known brand), or better, a USB SSD for TMS's `data` folder. Preparing
  videos writes a lot.
- Use a proper power supply (5 V / 3 A for a Pi 4), not a TV's USB port.

## Docker or Podman

TMS runs in a container. You need [Docker with Compose](https://docs.docker.com/engine/install/), or Podman.

On Raspberry Pi OS, or another Debian or Ubuntu computer, Docker's own script installs both:

```sh
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```

Then log out and in again.

## Your media, and room for it

Your media goes in folders on that computer. TMS prepares a copy of each video for streaming, and those copies take
about as much room as the originals. Plan your drives with that in mind.

## A home network

TMS is meant to be reached from your home network only, not from the internet. Phones, computers and TVs on the same
network can use it.
