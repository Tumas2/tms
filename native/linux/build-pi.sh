#!/bin/bash
# Builds the TMS app for the Raspberry Pi (arm64, Raspberry Pi OS / Debian 13) in a container
# (native/linux/Containerfile.pi). Output: native/src-tauri/target-pi/aarch64-unknown-linux-gnu/release/tms.
# Usage: native/linux/build-pi.sh [cargo args…]; default: a release build. Rust's cache: Podman volume tms-pi-cargo.
set -euo pipefail
cd "$(dirname "$0")/../.."
podman build -q -t tms-pi-build -f native/linux/Containerfile.pi native/linux >/dev/null
args=("$@")
[ ${#args[@]} -eq 0 ] && args=(build --release)
podman run --rm --userns=keep-id --security-opt label=disable \
    -v "$PWD":/repo -v tms-pi-cargo:/home/builder/.cargo:U -e CARGO_HOME=/home/builder/.cargo \
    -e CARGO_TARGET_DIR=/repo/native/src-tauri/target-pi \
    -w /repo/native/src-tauri tms-pi-build cargo "${args[@]}" --target aarch64-unknown-linux-gnu
