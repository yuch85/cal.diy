#!/usr/bin/env bash
# Read-only DB verification for the course-scheduling schema, to run
# against a REAL database before any live migrate is considered. Checks
# that the expected constraints exist and reports the actual data state
# (counts, NULL emails, empty displayNames) that a migration plan must
# account for. Mutates nothing; never assumes an empty DB.
# Usage: DATABASE_URL=postgres://... bash scripts/verify-course-db.sh
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"

psql "$DATABASE_URL" --no-psqlrc -v ON_ERROR_STOP=1 -P pager=off <<'SQL'
\echo '=== required course tables ==='
SELECT tablename FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('CourseCohort','CourseMembership','CourseLesson','CoursePhaseOpening',
                    'PhaseSchedulingRound','PhaseAvailability','PhaseTimeProposal',
                    'PhaseTimeProposalResponse','LessonAssignment','LessonRequiredAttendee',
                    'CourseParticipantLink','LessonAttendanceChoice','PhaseOfferedDate')
ORDER BY 1;

\echo '=== required unique indexes ==='
-- Prisma @@unique creates plain unique INDEXES, visible in pg_indexes;
-- they do NOT appear in pg_constraint (lane C real-DB finding, 29 Nov
-- 2026: checking pg_constraint silently reports nothing).
SELECT indexname FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN ('PhaseSchedulingRound_cohortId_phase_key',
                    'CourseMembership_cohortId_email_role_key',
                    'LessonAssignment_lessonId_key',
                    'CourseParticipantLink_tokenHash_key',
                    'PhaseTimeProposalResponse_proposalId_membershipId_key',
                    'PhaseOfferedDate_cohortId_phase_date_key')
ORDER BY 1;

\echo '=== LessonAssignmentStatus enum values ==='
SELECT enumlabel FROM pg_enum
WHERE enumtypid = '"LessonAssignmentStatus"'::regtype
ORDER BY enumsortorder;

\echo '=== data state: row counts ==='
SELECT 'CourseCohort' AS t, count(*) FROM "CourseCohort"
UNION ALL SELECT 'CourseMembership', count(*) FROM "CourseMembership"
UNION ALL SELECT 'CourseLesson', count(*) FROM "CourseLesson"
UNION ALL SELECT 'PhaseSchedulingRound', count(*) FROM "PhaseSchedulingRound"
UNION ALL SELECT 'PhaseAvailability', count(*) FROM "PhaseAvailability"
UNION ALL SELECT 'LessonAssignment', count(*) FROM "LessonAssignment";

\echo '=== backfill risk: NULL emails / empty displayNames ==='
SELECT count(*) FILTER (WHERE "email" IS NULL) AS null_email,
       count(*) FILTER (WHERE btrim("displayName") = '') AS empty_display_name,
       count(*) AS total
FROM "CourseMembership";

\echo '=== rounds by state / assignments by status ==='
SELECT state, count(*) FROM "PhaseSchedulingRound" GROUP BY 1 ORDER BY 1;
SELECT status, count(*) FROM "LessonAssignment" GROUP BY 1 ORDER BY 1;
SQL
echo "course DB verification completed (read-only)"
