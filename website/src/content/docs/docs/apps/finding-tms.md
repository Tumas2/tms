---
title: How apps find TMS
description: How the apps and browsers reach your TMS server on the home network.
sidebar:
  order: 1
---

## In a browser

Open `http://<the server's address>:4100`. Any browser on your home network works: computers, tablets, phones and
iPhones, and smart TVs.

## In the apps

The TMS apps find the server by themselves on the same Wi-Fi. TMS announces itself on the network (mDNS, as
`_tms._tcp`), with a name of its own like `tms-<id>.local`. If the app can't find it, you can type the address
instead. The app remembers the server for next time.

For the announcement to reach your devices, TMS runs on the host's network (`network_mode: host` in
`compose.yaml`).

## Away from home

TMS is made for your home network only. It has no passwords, so don't open its port to the internet in your router. Away
from home, the apps use what you've
downloaded. See [the Android app](/docs/apps/android/).

## Versions

TMS, the apps and the TMS box share one version number, but they don't need to have the same one. They do have to
understand each other. If an app is too old for your TMS, or the other way
round, it tells you which one to update.
