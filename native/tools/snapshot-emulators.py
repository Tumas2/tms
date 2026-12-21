#!/usr/bin/env python3
"""Takes a snapshot of the emulators the TMS apps use ("pinned emulators").

libretro's nightly builds change every day and its stable releases have no Android cores, so TMS
pins its own copy: every core for every platform, fetched at the same moment, published as a
GitHub release of Tumas2/tms (with a credit and a link to the exact source of each core),
and described in native/emulators.json. TMS serves both to its apps on the LAN, and
save states load wherever the snapshot matches.

Usage: native/tools/snapshot-emulators.py <snapshot name, e.g. emulators-1> [--publish]
Without --publish it only downloads into tmp/<snapshot>/ and writes the manifest and the notes.
       native/tools/snapshot-emulators.py --add <core> [--publish]
adds one new console's core to the current snapshot (today's build), leaving the other cores as they
are, so their save states keep loading; --publish uploads its files to the snapshot's release.
Needs gh (logged in) for the source commits and for publishing.
"""
import datetime
import hashlib
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile

BUILDBOT = "https://buildbot.libretro.com/nightly"
REPO = "Tumas2/tms"

# TMS's console names → cores (the same as GameHost.kt and desktop/games.rs).
CONSOLES = {
    "gb": "gambatte",
    "gba": "mgba",
    "nds": "melonds",
    "nes": "fceumm",
    "snes": "snes9x",
    "n64": "mupen64plus_next",
    "segaMS": "genesis_plus_gx",
    "segaMD": "genesis_plus_gx",
    "segaGG": "genesis_plus_gx",
    "psx": "pcsx_rearmed",
    # PlayStation 2: only in the apps (no browser emulator); the owner's BIOS from TMS.
    "ps2": "pcsx2",
}

# Each core's credit and its source (libretro's build of it).
CORES = {
    "gambatte": ("Gambatte", "sinamas and the libretro team", "GPLv2", "libretro/gambatte-libretro"),
    "mgba": ("mGBA", "endrift (Vicki Pfau)", "MPLv2.0", "libretro/mgba"),
    "melonds": ("melonDS", "Arisotura and the melonDS team", "GPLv3", "libretro/melonds"),
    "fceumm": ("FCEUmm", "the FCEU team", "GPLv2", "libretro/libretro-fceumm"),
    "snes9x": ("Snes9x", "the Snes9x team", "Non-commercial", "libretro/snes9x"),
    "mupen64plus_next": ("Mupen64Plus-Next", "the Mupen64Plus team", "GPLv2", "libretro/mupen64plus-libretro-nx"),
    "genesis_plus_gx": ("Genesis Plus GX", "Charles MacDonald, Eke-Eke", "Non-commercial", "libretro/Genesis-Plus-GX"),
    "pcsx_rearmed": ("PCSX ReARMed", "the PCSX team, notaz", "GPLv2", "libretro/pcsx_rearmed"),
    # LRPS2: libretro's PlayStation 2 core, from PCSX2 (file name pcsx2_libretro).
    "pcsx2": ("LRPS2 (PCSX2)", "the PCSX2 team and the libretro team", "GPLv3", "libretro/ps2"),
}

# RetroArch itself, which every app brings its own copy of (Windows, Linux and the TV box), so save
# states match everywhere: libretro's stable release, served by TMS like the cores.
RETROARCH_VERSION = "1.22.2"
FRONTENDS = {
    "windows-x86_64": f"https://buildbot.libretro.com/stable/{RETROARCH_VERSION}/windows/x86_64/RetroArch.7z",
    "linux-x86_64": f"https://buildbot.libretro.com/stable/{RETROARCH_VERSION}/linux/x86_64/RetroArch.7z",
    # No stable build for Linux ARM: built by us from the same tag (on a Pi), and put in the snapshot's folder before this runs.
    "linux-aarch64": None,
}
# Cores libretro doesn't build for a platform: built by us from the commit the other platforms'
# builds come from, and put in the snapshot's folder (<core>-<platform>.so.zip) before this runs.
OWN_BUILDS = {("mupen64plus_next", "linux-aarch64")}

# Platforms: the build server's folder and file name for a core.
PLATFORMS = {
    "android-arm64-v8a": ("android/latest/arm64-v8a", "{core}_libretro_android.so.zip"),
    "android-x86_64": ("android/latest/x86_64", "{core}_libretro_android.so.zip"),
    "linux-x86_64": ("linux/x86_64/latest", "{core}_libretro.so.zip"),
    "linux-aarch64": ("linux/aarch64/latest", "{core}_libretro.so.zip"),
    "windows-x86_64": ("windows/x86_64/latest", "{core}_libretro.dll.zip"),
}


def build_name(core, platform):
    # Android's N64 core is the same emulator built for OpenGL ES 3 (the same machine state).
    return "mupen64plus_next_gles3" if core == "mupen64plus_next" and platform.startswith("android") else core


def build_dates(folder):
    # The build server's index: "2026-10-18 1c71fe40 mgba_libretro.so.zip" (date, checksum, file).
    with urllib.request.urlopen(f"{BUILDBOT}/{folder}/.index-extended", timeout=60) as response:
        lines = response.read().decode().splitlines()
    return {parts[2]: parts[0] for parts in (line.split() for line in lines) if len(parts) == 3}


def source_commit(repo, date):
    # The newest commit on the default branch by the end of the build day: the source of that build.
    until = f"{date}T23:59:59Z"
    out = subprocess.run(["gh", "api", f"repos/{repo}/commits?until={until}&per_page=1", "-q", ".[0].sha"], capture_output=True, text=True)
    return out.stdout.strip() or None


def fetch_core(core, out, dates):
    """Downloads one core for every platform into out/; its manifest entry."""
    name, authors, license_name, repo = CORES[core]
    entry = {"name": name, "authors": authors, "license": license_name, "files": {}, "sources": {}}
    for platform, (folder, pattern) in PLATFORMS.items():
        remote = pattern.format(core=build_name(core, platform))
        local = f"{core}-{platform}{remote[remote.index('.'):]}"
        path = os.path.join(out, local)
        own = (core, platform) in OWN_BUILDS
        if not os.path.exists(path):
            if own:
                sys.exit(f"{local}: build it first (OWN_BUILDS)")
            try:
                urllib.request.urlretrieve(f"{BUILDBOT}/{folder}/{remote}", path)
            except urllib.error.HTTPError as error:
                # Not built for this platform (PS2 has no Android x86_64 build): that app can't play it.
                print(f"{core} {platform}: not on the build server ({error.code}), skipped", flush=True)
                continue
        with open(path, "rb") as f:
            data = f.read()
        # Our own build: from the same source as the other platforms' builds of that day.
        date = dates[platform].get(remote) or (dates["linux-x86_64"].get(f"{core}_libretro.so.zip") if own else None)
        # The core's own file name inside the zip (the apps install it under this name; Android's
        # N64 build is mupen64plus_next_gles3_libretro_android.so).
        with zipfile.ZipFile(path) as z:
            library = next((n for n in z.namelist() if n.endswith((".so", ".dll"))), None)
        entry["files"][platform] = {"file": local, "size": len(data), "sha256": hashlib.sha256(data).hexdigest(), "built": date, "library": library}
        if date and date not in entry["sources"]:
            commit = source_commit(repo, date)
            entry["sources"][date] = f"https://github.com/{repo}/tree/{commit}" if commit else f"https://github.com/{repo}"
        print(f"{core} {platform}: {len(data) // 1024} KB, built {date}", flush=True)
    return entry


def add_core(core, publish):
    """Adds one core to the current snapshot (native/emulators.json) without touching the others."""
    here = os.path.dirname(os.path.abspath(__file__))
    native = os.path.dirname(here)
    manifest_path = os.path.join(native, "emulators.json")
    with open(manifest_path) as f:
        manifest = json.load(f)
    snapshot = manifest["snapshot"]
    out = os.path.join(native, "..", "tmp", snapshot)
    os.makedirs(out, exist_ok=True)
    dates = {platform: build_dates(folder) for platform, (folder, _) in PLATFORMS.items()}
    manifest["cores"][core] = fetch_core(core, out, dates)
    for console, name in CONSOLES.items():
        if name == core:
            manifest["consoles"][console] = core
    with open(manifest_path, "w") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    if publish:
        files = [os.path.join(out, entry["file"]) for entry in manifest["cores"][core]["files"].values()]
        subprocess.run(["gh", "release", "upload", snapshot, "-R", REPO, "--clobber", *files], check=True)
    print(f"added {core} to {snapshot}; files in {out}")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    if sys.argv[1] == "--add":
        if len(sys.argv) < 3 or sys.argv[2] not in CORES:
            sys.exit(__doc__)
        return add_core(sys.argv[2], "--publish" in sys.argv)
    snapshot = sys.argv[1]
    publish = "--publish" in sys.argv
    here = os.path.dirname(os.path.abspath(__file__))
    native = os.path.dirname(here)
    out = os.path.join(native, "..", "tmp", snapshot)
    os.makedirs(out, exist_ok=True)

    manifest = {
        "snapshot": snapshot,
        "made": datetime.date.today().isoformat(),
        "release": f"https://github.com/{REPO}/releases/tag/{snapshot}",
        "consoles": CONSOLES,
        "cores": {},
    }
    dates = {platform: build_dates(folder) for platform, (folder, _) in PLATFORMS.items()}
    for core in CORES:
        entry = fetch_core(core, out, dates)
        manifest["cores"][core] = entry

    manifest["frontends"] = {"retroarch": {"name": "RetroArch", "authors": "the libretro team", "license": "GPLv3",
                                            "version": RETROARCH_VERSION, "source": f"https://github.com/libretro/RetroArch/tree/v{RETROARCH_VERSION}", "files": {}}}
    for platform, url in FRONTENDS.items():
        local = f"retroarch-{RETROARCH_VERSION}-{platform}.7z"
        path = os.path.join(out, local)
        if not os.path.exists(path):
            if url is None:
                sys.exit(f"{local}: build it first (FRONTENDS)")
            urllib.request.urlretrieve(url, path)
        with open(path, "rb") as f:
            digest = hashlib.sha256()
            for chunk in iter(lambda: f.read(1 << 20), b""):
                digest.update(chunk)
        manifest["frontends"]["retroarch"]["files"][platform] = {"file": local, "size": os.path.getsize(path), "sha256": digest.hexdigest(), "built": None}
        print(f"retroarch {platform}: {os.path.getsize(path) // (1 << 20)} MB", flush=True)

    with open(os.path.join(native, "emulators.json"), "w") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")

    notes = [
        f"# Emulators for the TMS apps ({snapshot})",
        "",
        "The libretro emulator cores the TMS apps (phone, tablet, desktop, TV box) play games with, one copy for every platform, "
        "taken from libretro's build server at the same moment so save states move between devices. TMS serves them to its apps; "
        "see `native/emulators.json`. Nothing here is sold: TMS is free.",
        "",
        "| Emulator | By | Licence | Source of these builds |",
        "|---|---|---|---|",
    ]
    for core, entry in manifest["cores"].items():
        sources = ", ".join(f"[{date}]({url})" for date, url in sorted(entry["sources"].items()))
        notes.append(f"| {entry['name']} (`{core}`) | {entry['authors']} | {entry['license']} | {sources} |")
    notes.append(f"| RetroArch {RETROARCH_VERSION} (Windows, Linux; Linux ARM built by TMS from the tag) | the libretro team | GPLv3 | [v{RETROARCH_VERSION}](https://github.com/libretro/RetroArch/tree/v{RETROARCH_VERSION}) |")
    notes += ["", "Thanks to everyone who makes these emulators, and to the libretro team for building them."]
    notes_path = os.path.join(out, "NOTES.md")
    with open(notes_path, "w") as f:
        f.write("\n".join(notes) + "\n")

    if publish:
        files = [os.path.join(out, entry["file"]) for core in manifest["cores"].values() for entry in core["files"].values()]
        files += [os.path.join(out, entry["file"]) for entry in manifest["frontends"]["retroarch"]["files"].values()]
        subprocess.run(["gh", "release", "create", snapshot, "-R", REPO, "--title", f"Emulators ({snapshot})", "--notes-file", notes_path, "--latest=false", *files], check=True)
    print("manifest: native/emulators.json; notes:", notes_path)


if __name__ == "__main__":
    main()
