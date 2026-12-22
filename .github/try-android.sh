#!/bin/bash
# Opens the built Android app in an emulator (release.yml, try-android): it stays open, also the second time, and it's the
# right version. Usage: try-android.sh <apk> <version>
set -euo pipefail
apk=$1 version=$2 app=se.tums.tms
mkdir -p tried
adb install "$apk"
adb shell dumpsys package $app | grep -q "versionName=$version" || { echo "Not version $version"; exit 1; }
for time in first second; do
  adb logcat -c
  adb shell monkey -p $app -c android.intent.category.LAUNCHER 1 >/dev/null
  sleep 25
  adb exec-out screencap -p > "tried/$time.png"
  adb logcat -d > "tried/$time.log"
  pid=$(adb shell pidof $app || true)
  if [ -z "$pid" ] || grep -q "FATAL EXCEPTION" "tried/$time.log"; then
    echo "TMS closed when opened (the $time time):"
    grep -A15 "FATAL EXCEPTION" "tried/$time.log" || true
    exit 1
  fi
  echo "Open the $time time (process $pid)"
  adb shell am force-stop $app
done
