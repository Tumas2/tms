# Installing TMS

TMS runs in a container (Docker or Podman) on a computer that's always on, at home. It's only meant to be reached from
your home network.

## What you need

- A Linux computer that stays on: a mini PC, a NAS, or a Raspberry Pi 4 (64-bit; tried and tested. A Raspberry Pi 5
  should work too, but hasn't been tested yet). On a Raspberry Pi, use a good
  memory card (A1/A2, from a known brand), or better, a USB SSD for TMS's `data` folder: preparing videos writes a lot.
  Use a proper power supply (5 V / 3 A for a Pi 4), not a TV's USB port.
- Docker with Compose (https://docs.docker.com/engine/install/), or Podman. On Raspberry Pi OS or another Debian or
  Ubuntu computer, Docker's own script installs both: `curl -fsSL https://get.docker.com | sudo sh`, then
  `sudo usermod -aG docker $USER` and log in again.
- Your media in folders on that computer, or room for it there.

## Setting it up

1. Make a folder for TMS, for example `~/tms`, and put [compose.yaml](compose.yaml) from this repository in it.
2. Open `compose.yaml` and change the lines marked **CHANGE**:
   - your time zone;
   - each media folder, with the same path on both sides, ending in `:ro` (leave out `:ro` for folders where TMS may
     delete files: see Manage › Libraries);
   - a folder for backups, ideally on a different drive;
   - **Raspberry Pi 4:** remove the `#` in front of the `/dev/video11` line, so TMS can use the Pi's H.264 chip
     (videos are prepared about 5 times faster than on its processor).
3. In that folder, run:
   ```sh
   docker compose up -d
   ```
4. Open `http://<the computer's address>:4100` in a browser. A new TMS starts with a short **setup** (time zone, your
   name, where your media goes, a few extras), which makes the folders and libraries for you.
5. In TMS, go to **Manage** for anything setup didn't do:
   - **Libraries**: add your media folders, typing the same paths as in `compose.yaml`, then press **Scan for new
     files** on each. New files are also found by themselves every 15 minutes.
   - **New files**: what the scan found waits here. Check the titles, tick them and press **Import selected**; they're
     then prepared for streaming (Manage › Queue shows how far along).
   - **Backups**: type the backup folder's path, then press **Back up now** to check it works.
   - **Updates**: pick the time TMS may update itself each night.

TMS starts by itself with the computer. Its data (database and pictures) is in the `data` folder next to
`compose.yaml`; prepared copies of your videos are kept next to each library, in a hidden `.tms-prepared` folder.

**The Android app:** download `tms.apk` from the repository's releases and open it on the phone. On the same Wi-Fi it
finds TMS by itself.

## Updates

The updater next to TMS asks it every minute whether to update. Each night at the chosen time, TMS says yes, unless
someone is watching or listening; then it waits until nothing has played for 10 minutes. **Update now** in Manage ›
Updates updates right away.

By hand, in the TMS folder:
```sh
docker compose pull
docker compose up -d
```

## Podman

- Use `podman compose up -d` instead of `docker compose up -d`.
- For the updater: `systemctl --user enable --now podman.socket`, and in `compose.yaml` use
  `/run/user/<your user id>/podman/podman.sock` instead of `/var/run/docker.sock` (see the comment there).
- So TMS starts with the computer: `systemctl --user enable podman-restart.service`, and, so it runs even when you're
  not logged in, `sudo loginctl enable-linger $USER`.

## A TMS box (Raspberry Pi on a TV)

A Raspberry Pi 4 with Raspberry Pi OS Lite (64-bit) can be both the server and the TV box:

1. Set up the Pi with Raspberry Pi Imager, with a user called `tms`, and get TMS's files on it:
   `sudo apt install -y git && git clone https://github.com/Tumas2/tms tms-setup`. (TMS keeps its data in `~/tms`, so the files
   go somewhere else.) The folder can be deleted afterwards.
2. In that folder, `sudo bash box/pi-netboot/pi-setup.sh`: the TV app, what it needs, the remote over HDMI-CEC, USB drives that
   mount by themselves and remote buttons. The TV app updates itself at night, when nothing plays.
3. Run TMS on the box with Podman: `sudo bash box/podman/setup.sh` (TMS as a service, and the nightly updater).
