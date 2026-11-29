#!/usr/bin/env bash
# Starts the production server on a port taken from the environment.
# Nothing is hardcoded: the host owner allocates the port (CALDIY_PORT)
# and this script refuses to start without one, so a port collision is
# never guessed past. Binds loopback only; put a reverse proxy in front.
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

# Refuse if something already listens there.
if (exec 3<>"/dev/tcp/127.0.0.1/$CALDIY_PORT") 2>/dev/null; then
  echo "port $CALDIY_PORT is already in use; ask the host owner for another" >&2; exit 3
fi

export PORT="$CALDIY_PORT"
exec yarn workspace @calcom/web next start -H 127.0.0.1 -p "$PORT"
