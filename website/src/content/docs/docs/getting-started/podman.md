---
title: Install with Podman
description: What is different when you run TMS with Podman instead of Docker.
sidebar:
  order: 3
---

Follow [Install TMS](/docs/getting-started/install/), with these changes:

- Use `podman compose up -d` instead of `docker compose up -d`.
- For the updater, turn on Podman's socket:
  ```sh
  systemctl --user enable --now podman.socket
  ```
  Then in `compose.yaml`, use `/run/user/<your user id>/podman/podman.sock` instead of `/var/run/docker.sock`. The
  comment there shows where.
- So TMS starts with the computer:
  ```sh
  systemctl --user enable podman-restart.service
  ```
  And so it runs even when you're not logged in:
  ```sh
  sudo loginctl enable-linger $USER
  ```
