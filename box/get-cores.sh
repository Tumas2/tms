#!/bin/bash
# Gets the emulators (libretro cores) the TMS box plays games with, from the TMS server: the pinned
# snapshot every TMS app uses (native/emulators.json), so save
# states move between the box, the phone and the desktop app. Into cores/ next to this script, with
# cores/snapshot naming the snapshot. Usage: get-cores.sh [TMS address, default http://localhost:4100].
# Needs curl, python3 and patchelf.
set -euo pipefail
cd "$(dirname "$0")"
server=${1:-http://localhost:4100}
mkdir -p cores
curl -sf "$server/api/emulators" -o cores/manifest.json
python3 - "$server" <<'PY'
import hashlib, io, json, os, subprocess, sys, urllib.request, zipfile
server = sys.argv[1]
manifest = json.load(open("cores/manifest.json"))
for core, entry in manifest["cores"].items():
    file = entry["files"].get("linux-x86_64")
    if not file or not file["url"]:
        sys.exit(f"{core}: TMS doesn't have the Linux file of {manifest['snapshot']}")
    data = urllib.request.urlopen(server + file["url"], timeout=120).read()
    if hashlib.sha256(data).hexdigest() != file["sha256"]:
        sys.exit(f"{core}: the file doesn't match its checksum")
    zipfile.ZipFile(io.BytesIO(data)).extractall("cores")
    # Some are built asking for an executable stack, which newer glibc refuses to load
    # ("cannot enable executable stack as shared object requires"); none of them needs it.
    subprocess.run(["patchelf", "--clear-execstack", f"cores/{core}_libretro.so"], check=True)
    print(core)
open("cores/snapshot", "w").write(manifest["snapshot"])
PY
