# Course portal: start on a host

1. The host owner allocates a free port and exports `CALDIY_PORT`.
2. Build once: `yarn build` (production build must pass before going live).
3. Apply migrations: `yarn workspace @calcom/prisma db-deploy`.
4. Start: `CALDIY_PORT=<port> ./deploy/start-course.sh`. It binds 127.0.0.1 by default. If the reverse proxy is on another machine, set `CALDIY_BIND` to this host's single LAN IPv4 address (wildcards are refused).
5. Put the reverse proxy route in front of that port. Notices stay disabled
   until the sending wording and trigger are approved.

No port, secret or host name is committed here.
