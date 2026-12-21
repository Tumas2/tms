---
title: Install with Docker
description: What is different when you run TMS with Docker instead of Podman.
sidebar:
  order: 3
---

TMS works with Docker too, though [Podman](/docs/getting-started/install/) uses less of the computer.

## Installing Docker

You need [Docker with Compose](https://docs.docker.com/engine/install/). On Raspberry Pi OS, or another Debian or
Ubuntu computer, Docker's own script installs both:

```sh
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```

Then log out and in again.

## Setting it up

Follow [Install TMS](/docs/getting-started/install/), with these changes:

- In `compose.yaml`, keep `/var/run/docker.sock` for the updater.
- Skip the Podman socket and the `systemctl` and `loginctl` steps. Docker starts TMS with the computer by itself.
- Start TMS with:
  ```sh
  docker compose up -d
  ```
- Where the docs say `podman compose`, use `docker compose`.
