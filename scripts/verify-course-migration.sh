#!/usr/bin/env bash
# Repeatable guard: the committed course migrations, concatenated in
# order, must contain exactly the statements of a fresh `prisma migrate
# diff` from the last pre-course main commit's schema to the current
# schema. Baseline pinned to 4e060600f7 (main after PR #1, before the
# phase-wide merge train of 29 Nov 2026) now that the course chain is
# merged - origin/main itself already contains the course schema. Comparison is
# order-insensitive and SEMANTIC: statements are normalized to facts
# (enum definitions, table columns, table constraints, indexes, drops)
# so an additive later migration's ALTER TABLE ... ADD COLUMN matches
# the same column shown inside CREATE TABLE in a fresh full diff. Any
# missing, extra or altered fact fails. Catches schema/migration drift
# (the PR2 class of defect).
# Usage: DATABASE_URL=... DATABASE_DIRECT_URL=... bash scripts/verify-course-migration.sh
set -euo pipefail
cd "$(dirname "$0")/.."
MAIN_SCHEMA="$(mktemp)"; REGEN="$(mktemp)"; CONCAT="$(mktemp)"
trap 'rm -f "$MAIN_SCHEMA" "$REGEN" "$CONCAT"' EXIT
git show 4e060600f747fe0639cfeac2c0f5db15b11312d9:packages/prisma/schema.prisma > "$MAIN_SCHEMA"
npx prisma@6.16.1 migrate diff \
  --from-schema-datamodel "$MAIN_SCHEMA" \
  --to-schema-datamodel packages/prisma/schema.prisma \
  --script > "$REGEN"
for f in packages/prisma/migrations/20261129080000_course_phase_wide_v2/migration.sql \
         packages/prisma/migrations/20261129090000_course_membership_email_dedupe/migration.sql \
         packages/prisma/migrations/20261129100000_lesson_assignment_status/migration.sql \
         packages/prisma/migrations/20261129110000_phase_offered_date/migration.sql \
         packages/prisma/migrations/20261129120000_course_outbox_notice/migration.sql \
         packages/prisma/migrations/20261129130000_course_notice_dispatch/migration.sql \
         packages/prisma/migrations/20261129140000_course_membership_email_confirm/migration.sql \
         packages/prisma/migrations/20261129150000_course_lesson_meeting_url/migration.sql; do
  cat "$f" >> "$CONCAT"
done
python3 - "$REGEN" "$CONCAT" <<'PYEOF'
import re, sys

def normalize(path):
    raw = open(path).read()
    # strip comment lines
    raw = "\n".join(l for l in raw.splitlines() if not l.strip().startswith("--"))
    stmts = [s.strip() for s in raw.split(";") if s.strip()]
    facts = set()

    def ws(s):
        return re.sub(r"\s+", " ", s).strip().rstrip(",").strip()

    def split_top(s):
        parts, depth, cur = [], 0, ""
        for ch in s:
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
            if ch == "," and depth == 0:
                parts.append(cur)
                cur = ""
            else:
                cur += ch
        if cur.strip():
            parts.append(cur)
        return [p.strip() for p in parts]

    addvals = {}
    addvals = {}
    for st in stmts:
        st2 = ws(st).replace('"public"."', '"')
        am = re.match(r"ALTER TYPE \"(\w+)\" ADD VALUE '(\w+)'$", st2)
        if am:
            addvals.setdefault(am.group(1), set()).add(am.group(2))

    for st in stmts:
        st = ws(st).replace('"public"."', '"')
        if re.match(r"ALTER TYPE \"(\w+)\" ADD VALUE '(\w+)'$", st):
            continue  # folded into the ENUM fact below
        m = re.match(r'CREATE TYPE "(\w+)" AS ENUM \((.*)\)$', st)
        if m:
            vals = sorted(set(v.strip().strip("'") for v in m.group(2).split(",")) | addvals.get(m.group(1), set()))
            facts.add(f"ENUM|{m.group(1)}|{','.join(vals)}")
            continue
        m = re.match(r'CREATE TABLE "(\w+)" \((.*)\)$', st)
        if m:
            t = m.group(1)
            for item in split_top(m.group(2)):
                item = ws(item)
                cm = re.match(r'"(\w+)" (.*)$', item)
                if cm and not item.startswith("CONSTRAINT"):
                    facts.add(f"COLUMN|{t}|{cm.group(1)}|{ws(cm.group(2))}")
                else:
                    facts.add(f"TCONSTRAINT|{t}|{item}")
            continue
        m = re.match(r'CREATE (UNIQUE )?INDEX "(\w+)" ON "(\w+)"\((.*)\)$', st)
        if m:
            facts.add(f"INDEX|{m.group(2)}|{'UNIQUE' if m.group(1) else 'PLAIN'}|{m.group(3)}|{ws(m.group(4))}")
            continue
        m = re.match(r'ALTER TABLE "(\w+)" (.*)$', st)
        if m:
            t = m.group(1)
            for action in split_top(m.group(2)):
                action = ws(action)
                am = re.match(r'ADD COLUMN "(\w+)" (.*)$', action)
                if am:
                    facts.add(f"COLUMN|{t}|{am.group(1)}|{ws(am.group(2))}")
                    continue
                am = re.match(r'DROP COLUMN "(\w+)"$', action)
                if am:
                    facts.add(f"DROPCOLUMN|{t}|{am.group(1)}")
                    continue
                am = re.match(r'ALTER COLUMN "(\w+)" (.*)$', action)
                if am:
                    facts.add(f"ALTERCOL|{t}|{am.group(1)}|{ws(am.group(2))}")
                    continue
                am = re.match(r'ADD CONSTRAINT (.*)$', action)
                if am:
                    facts.add(f"TCONSTRAINT|{t}|{ws(am.group(1))}")
                    continue
                am = re.match(r'DROP CONSTRAINT "(\w+)"$', action)
                if am:
                    facts.add(f"DROPCONSTRAINT|{t}|{am.group(1)}")
                    continue
                facts.add(f"ALTER|{t}|{action}")
            continue
        m = re.match(r'DROP TABLE "(\w+)"$', st)
        if m:
            facts.add(f"DROPTABLE|{m.group(1)}")
            continue
        m = re.match(r'DROP TYPE "(\w+)"$', st)
        if m:
            facts.add(f"DROPTYPE|{m.group(1)}")
            continue
        m = re.match(r'DROP INDEX "(\w+)"$', st)
        if m:
            facts.add(f"DROPINDEX|{m.group(1)}")
            continue
        facts.add(f"STMT|{st}")
    return facts

regen = normalize(sys.argv[1])
concat = normalize(sys.argv[2])
if regen == concat:
    print("course migrations match schema")
    sys.exit(0)
print("MIGRATION DRIFT", file=sys.stderr)
for f in sorted(regen - concat):
    print(f"  only in fresh diff:      {f}", file=sys.stderr)
for f in sorted(concat - regen):
    print(f"  only in committed files: {f}", file=sys.stderr)
sys.exit(1)
PYEOF
