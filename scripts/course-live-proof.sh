#!/usr/bin/env bash
# Isolated real-DB proof for the course-scheduling lane (Lane C).
# Boots a throwaway userland Postgres (embedded-postgres npm binaries -
# no docker, no host services), applies the repo's REAL migration chain
# with prisma migrate deploy, then runs the REAL course handlers through
# a real generated Prisma client and asserts the scheduling contract:
# propose/confirm CAS, true-concurrency single-winner, held/cancelled
# re-flow semantics, and offered-set bounding end-to-end.
# Synthetic fixture data only; nothing leaves the machine.
# Usage: bash scripts/course-live-proof.sh [workdir]
#   EXPECT_FIXED=true  flips the offered-set assertions to expect the
#                      corrected (bounded) behavior instead of documenting
#                      the c0d5664 gap reproduction.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORKDIR="${1:-$(mktemp -d /tmp/course-live-proof.XXXX)}"
mkdir -p "$WORKDIR"
PORT="${PORT:-54329}"
export DATABASE_URL="postgresql://verify:verify@localhost:${PORT}/caldiy"
export DATABASE_DIRECT_URL="$DATABASE_URL"
if [ -n "${EXPECTED_PIN:-}" ]; then
  ACTUAL_PIN="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
  if [ "$ACTUAL_PIN" != "$EXPECTED_PIN" ]; then
    echo "FATAL: pin mismatch - EXPECTED_PIN=$EXPECTED_PIN but COURSE_SRC checkout is $ACTUAL_PIN" >&2
    exit 1
  fi
  echo "== pin verified: $ACTUAL_PIN"
else
  echo "WARN: EXPECTED_PIN not set; running against $(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || echo unknown) unverified" >&2
fi
echo "== workdir: $WORKDIR"
cd "$WORKDIR"
[ -f package.json ] || npm init -y >/dev/null
npm i --no-audit --no-fund embedded-postgres tsx @trpc/server@11 zod prisma@6.16.1 >/dev/null 2>&1
mkdir -p src/stubs gen
cp "$REPO_ROOT/scripts/course-live-proof/proof.ts" src/
cp "$REPO_ROOT/scripts/course-live-proof/proof-outbox.ts" src/ 2>/dev/null || true
cp "$REPO_ROOT/scripts/course-live-proof/proof-floor.ts" src/ 2>/dev/null || true
cp "$REPO_ROOT/scripts/course-live-proof/proof-send.ts" src/ 2>/dev/null || true
cp "$REPO_ROOT/scripts/course-live-proof/stub-prisma.ts" src/stubs/prisma.ts
cp "$REPO_ROOT/scripts/course-live-proof/stub-enums.ts" src/stubs/enums.ts
cp "$REPO_ROOT/scripts/course-live-proof/stub-types.ts" src/stubs/types.ts
# Standalone schema: keep only the classic client generator.
python3 - "$REPO_ROOT/packages/prisma/schema.prisma" "$WORKDIR/gen/schema.prisma" <<'PY'
import re, sys
src = open(sys.argv[1]).read()
src = re.sub(r'generator \w+ \{.*?\n\}\n?', '', src, flags=re.S)
src += '\ngenerator client {\n  provider        = "prisma-client-js"\n  previewFeatures = ["views"]\n  output          = "%s/gen/client"\n}\n' % sys.argv[2].rsplit('/gen/', 1)[0]
open(sys.argv[2], 'w').write(src)
PY
cp -r "$REPO_ROOT/packages/prisma/migrations" gen/migrations
npx prisma@6.16.1 generate --schema gen/schema.prisma >/dev/null 2>&1
echo "== client generated"
# Boot throwaway Postgres (persists in workdir; kill on exit).
cat > boot.mjs <<'JS'
import EmbeddedPostgres from "embedded-postgres";
const pg = new EmbeddedPostgres({ databaseDir: process.argv[2], user: "verify", password: "verify", port: Number(process.argv[3]), persistent: true });
await pg.initialise(); await pg.start();
try { const c = pg.getPgClient(); await c.connect(); await c.query("CREATE DATABASE caldiy"); await c.end(); } catch {}
{ const c = pg.getPgClient("caldiy"); await c.connect(); await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await c.end(); } // fresh schema every run: stale-DB / wrong-pin runs fail loudly
JS
node boot.mjs "$WORKDIR/pgdata" "$PORT"
cleanup() { "$WORKDIR/node_modules/@embedded-postgres/linux-x64/native/bin/pg_ctl" -D "$WORKDIR/pgdata" -w stop >/dev/null 2>&1 || true; }
trap cleanup EXIT
echo "== applying real migration chain (prisma migrate deploy)"
npx prisma@6.16.1 migrate deploy --schema gen/schema.prisma
echo "== migrations applied"
cat > tsconfig.run.json <<JS
{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","target":"es2022","strict":false,"skipLibCheck":true,"esModuleInterop":true,"allowJs":true,
"paths":{"@calcom/prisma":["$WORKDIR/src/stubs/prisma.ts"],"@calcom/prisma/enums":["$WORKDIR/src/stubs/enums.ts"],"@calcom/trpc/server/types":["$WORKDIR/src/stubs/types.ts"],"@trpc/server":["$WORKDIR/node_modules/@trpc/server/dist/index.cjs"],"zod":["$WORKDIR/node_modules/zod/index.cjs"]}}}
JS
echo "== running handler proofs against the real DB"
COURSE_SRC="$REPO_ROOT" TSX_TSCONFIG_PATH="$WORKDIR/tsconfig.run.json" npx tsx src/proof.ts
if [ -f src/proof-outbox.ts ]; then
  echo "== running outbox proofs"
  COURSE_SRC="$REPO_ROOT" TSX_TSCONFIG_PATH="$WORKDIR/tsconfig.run.json" npx tsx src/proof-outbox.ts
fi
if [ -f src/proof-floor.ts ]; then
  echo "== running pool-floor proofs"
  COURSE_SRC="$REPO_ROOT" TSX_TSCONFIG_PATH="$WORKDIR/tsconfig.run.json" npx tsx src/proof-floor.ts
fi
if [ -f src/proof-send.ts ]; then
  echo "== running sender proofs (injected recording mailer, no external sends)"
  COURSE_SRC="$REPO_ROOT" TSX_TSCONFIG_PATH="$WORKDIR/tsconfig.run.json" npx tsx src/proof-send.ts
fi
echo "== done"
