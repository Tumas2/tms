#!/bin/bash
# Opens the built Linux app without a screen (release.yml, try-linux) and asks its page for the version, through the app's test
# channel (native/src-tauri/src/desktop/test_channel.rs). Usage: try-linux.sh <program> <version>
set -euo pipefail
export TMS_TEST_DIR=$(mktemp -d)
xvfb-run -a dbus-run-session "$1" > "$TMS_TEST_DIR/log" 2>&1 &
for i in $(seq 40); do
  sleep 2
  printf '%s' 'document.title + " " + window.tmsApp.version + " " + document.body.innerText.length' > "$TMS_TEST_DIR/cmd"
  mv "$TMS_TEST_DIR/cmd" "$TMS_TEST_DIR/cmd.js"
  [ -s "$TMS_TEST_DIR/out.txt" ] && break
done
answer=$(cat "$TMS_TEST_DIR/out.txt" 2>/dev/null || true)
echo "The app says: $answer"
pkill -x tms || true
[[ $answer == "TMS $2 "* ]] || { tail -20 "$TMS_TEST_DIR/log"; exit 1; }
