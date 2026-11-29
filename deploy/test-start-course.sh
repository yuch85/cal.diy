#!/usr/bin/env bash
# Offline checks for start-course.sh argument handling. Starts nothing:
# every case must exit before the server command runs.
set -u
cd "$(dirname "$0")"
fail=0
check() { # want_exit port
  CALDIY_PORT="$2" bash ./start-course.sh >/dev/null 2>&1; got=$?
  if [ "$got" != "$1" ]; then echo "FAIL port='$2' want=$1 got=$got"; fail=1; fi
}
env -u CALDIY_PORT bash ./start-course.sh >/dev/null 2>&1; [ $? -ne 0 ] || { echo "FAIL unset"; fail=1; }
check 1 ""
for p in abc 8080x 08080 080 99999999999999999999 65536 1023 80 -1 "80 80"; do check 2 "$p"; done
# in-use port is refused with exit 3
python3 -m http.server 0 --bind 127.0.0.1 >/tmp/.caldiy-t.out 2>&1 & srv=$!
sleep 1
port=$(python3 - <<'PY'
import socket
s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()
PY
)
kill $srv 2>/dev/null
python3 -m http.server "$port" --bind 127.0.0.1 >/dev/null 2>&1 & srv=$!
sleep 1; check 3 "$port"; kill $srv 2>/dev/null
[ "$fail" = 0 ] && echo "start-course.sh checks passed"
exit "$fail"
