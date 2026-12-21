#!/bin/bash
# Downloads Eden, the Switch emulator the TMS box plays Switch games in, into
# eden/ next to this script, unpacked (no FUSE needed). Switch games also need the owner's own keys,
# added in TMS (Manage › Libraries); Eden comes without them.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=v0.2.1
mkdir -p eden
curl -sfL -o eden/Eden.AppImage "https://stable.eden-emu.dev/$VERSION/Eden-Linux-$VERSION-amd64-clang-pgo.AppImage"
chmod +x eden/Eden.AppImage
rm -rf eden/squashfs-root
(cd eden && ./Eden.AppImage --appimage-extract >/dev/null)
rm eden/Eden.AppImage
echo "Eden $VERSION in $(pwd)/eden"
