# at.sh start | shot NAME | key KEYS | type TEXT | click X Y | stop : the new TMS app (TV mode) in a hidden screen
# AT_URL=<server> picks the server (default a test server at http://localhost:4101; none: the app finds or remembers one, as on the TV); AT_TV=0 runs it as a desktop app.
# The hidden test of the TMS app (TV mode) on the box, kept on the box as /tmp/at.sh.
# Copy it there: scp native/linux/tools/box-at.sh <box>:/tmp/at.sh
# AT_APP: the app to run (default ~/tms-app/tms).
APP=${AT_APP:-$HOME/tms-app/tms}
case "$1" in
start)
  pkill -f "^$APP" ; sleep 1
  nohup timeout 3600 gamescope --backend headless -W 1920 -H 1080 -w 1920 -h 1080 -r 60 -- env PATH=/tmp/rawrap:/usr/bin:/bin TMS_TV=${AT_TV:-1} TMS_TEST_DIR=/tmp/at $( [ "$AT_URL" = none ] || echo TMS_SERVER=${AT_URL:-http://localhost:4101} ) "$APP" >/tmp/at.log 2>&1 &
  sleep 10 ;;
shot) GAMESCOPE_WAYLAND_DISPLAY=gamescope-1 gamescopectl screenshot /tmp/at-$2.png >/dev/null 2>&1; sleep 1 ;;
key|type|click)
  # The test app's own display (from its log; the newest display can be another one).
  D=$(grep -o "Starting Xwayland on :[0-9]*" /tmp/at.log | tail -1 | grep -o ":[0-9]*")
  case "$1" in key) DISPLAY=$D xdotool key $2 ;; type) DISPLAY=$D xdotool type "$2" ;; click) DISPLAY=$D xdotool mousemove $2 $3 click 1 ;; esac ;;
stop) pkill -f "^$APP"; pkill -f "^gamescope --backend headless" ;;
esac
if [ "$1" = js ]; then rm -f /tmp/at/out.txt; printf "%s" "$2" > /tmp/at/cmd.js; for i in $(seq 1 50); do [ -f /tmp/at/out.txt ] && break; sleep 0.1; done; cat /tmp/at/out.txt 2>/dev/null; echo; fi
