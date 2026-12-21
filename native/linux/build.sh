#!/bin/bash
# Builds the TMS app for Linux in a container (native/linux/Containerfile), so the build tools stay
# off the server. The whole repo is shared (the app borrows box/'s RetroArch settings). Usage: native/linux/build.sh [cargo args…]; default: a release build of the app.
# The Rust build cache lives in a Podman volume (tms-linux-cargo), so later builds are quick.
set -euo pipefail
cd "$(dirname "$0")/../.."
podman build -q -t tms-linux-build -f native/linux/Containerfile native/linux >/dev/null
args=("$@")
[ ${#args[@]} -eq 0 ] && args=(build --release)
podman run --rm --userns=keep-id --security-opt label=disable \
    -v "$PWD":/repo -v tms-linux-cargo:/home/builder/.cargo:U -e CARGO_HOME=/home/builder/.cargo \
    -e CARGO_TARGET_DIR=/repo/native/src-tauri/target-linux \
    -w /repo/native/src-tauri tms-linux-build cargo "${args[@]}"
