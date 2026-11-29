#!/usr/bin/env bash
# Repeatable guard: the committed course migrations, concatenated in
# order, must contain exactly the statements of a fresh `prisma migrate
# diff` from merged main's schema to the branch schema. Comparison is
# order-insensitive (an additive later migration appends statements a
# fresh full diff would sort earlier) but set-exact: any missing, extra
# or altered statement fails. Catches schema/migration drift (the PR2
# class of defect).
# Usage: DATABASE_URL=... DATABASE_DIRECT_URL=... bash scripts/verify-course-migration.sh
set -euo pipefail
cd "$(dirname "$0")/.."
MAIN_SCHEMA="$(mktemp)"; REGEN="$(mktemp)"; CONCAT="$(mktemp)"
trap 'rm -f "$MAIN_SCHEMA" "$REGEN" "$CONCAT"' EXIT
git show origin/main:packages/prisma/schema.prisma > "$MAIN_SCHEMA"
npx prisma@6.16.1 migrate diff \
  --from-schema-datamodel "$MAIN_SCHEMA" \
  --to-schema-datamodel packages/prisma/schema.prisma \
  --script > "$REGEN"
for f in packages/prisma/migrations/20261129080000_course_phase_wide_v2/migration.sql \
         packages/prisma/migrations/20261129090000_course_membership_email_dedupe/migration.sql; do
  cat "$f" >> "$CONCAT"
done
diff -u <(grep -vE '^\s*(--|$)' "$REGEN" | sort) <(grep -vE '^\s*(--|$)' "$CONCAT" | sort)
echo "course migrations match schema"
