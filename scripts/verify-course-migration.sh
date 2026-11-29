#!/usr/bin/env bash
# Repeatable guard: the committed course migration must be byte-equal to a
# fresh `prisma migrate diff` from merged main's schema to the branch
# schema. Catches schema/migration drift (PR2 class of defect).
# Usage: DATABASE_URL=... DATABASE_DIRECT_URL=... bash scripts/verify-course-migration.sh
set -euo pipefail
cd "$(dirname "$0")/.."
git show origin/main:packages/prisma/schema.prisma > /tmp/course-guard-main.prisma
npx prisma@6.16.1 migrate diff \
  --from-schema-datamodel /tmp/course-guard-main.prisma \
  --to-schema-datamodel packages/prisma/schema.prisma \
  --script > /tmp/course-guard-regen.sql
diff -u /tmp/course-guard-regen.sql \
  packages/prisma/migrations/20261129080000_course_phase_wide_v2/migration.sql
echo "course migration matches schema"
