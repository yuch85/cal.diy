#!/usr/bin/env bash
# Starts the production server on a port taken from the environment.
# Nothing is hardcoded: the host owner allocates the port (CALDIY_PORT)
# and this script refuses to start without one, so a port collision is
# never guessed past. Binds loopback by default; put a reverse proxy in front.
# If the proxy is on another machine, set CALDIY_BIND to this host's one LAN
# IPv4 address. Wildcard addresses (0.0.0.0, ::) are refused on purpose.
# Secrets come from the environment file the host owner provides; this
# script never reads or prints them.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${CALDIY_PORT:?CALDIY_PORT is not set. The host owner must allocate a free port first.}"
case "$CALDIY_PORT" in (*[!0-9]*|"") echo "CALDIY_PORT must be a number" >&2; exit 2;; esac
# No leading zeros (08080 vs 8080 is ambiguous) and at most 5 digits, so the
# numeric comparison below can never overflow.
case "$CALDIY_PORT" in (0*) echo "CALDIY_PORT must not start with 0" >&2; exit 2;; esac
if [ "${#CALDIY_PORT}" -gt 5 ]; then echo "CALDIY_PORT must be 1024-65535" >&2; exit 2; fi
if [ "$CALDIY_PORT" -lt 1024 ] || [ "$CALDIY_PORT" -gt 65535 ]; then
  echo "CALDIY_PORT must be 1024-65535" >&2; exit 2
fi

BIND="${CALDIY_BIND-127.0.0.1}"
case "$BIND" in
  127.0.0.1) ;;
  0.0.0.0|::|"") echo "CALDIY_BIND must be one specific IPv4 address, not a wildcard" >&2; exit 2;;
  *[!0-9.]*|*..*|.*|*.) echo "CALDIY_BIND must be an IPv4 address like 192.168.8.200" >&2; exit 2;;
  *) if ! printf '%s' "$BIND" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' \
       || ! printf '%s' "$BIND" | tr . '\n' | awk '$1>255{bad=1} END{exit bad}'; then
       echo "CALDIY_BIND must be an IPv4 address like 192.168.8.200" >&2; exit 2
     fi;;
esac

# Refuse if something already listens there (on loopback or on the bind address).
for h in 127.0.0.1 "$BIND"; do
  if (exec 3<>"/dev/tcp/$h/$CALDIY_PORT") 2>/dev/null; then
    echo "port $CALDIY_PORT is already in use on $h; ask the host owner for another" >&2; exit 3
  fi
done

export PORT="$CALDIY_PORT"
exec yarn workspace @calcom/web next start -H "$BIND" -p "$PORT"
