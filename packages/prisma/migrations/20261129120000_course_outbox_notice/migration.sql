-- CreateEnum
CREATE TYPE "public"."CourseNoticeKind" AS ENUM ('ROUND_OPEN', 'CONFIRM_SUMMARY');

-- CreateEnum
CREATE TYPE "public"."CourseNoticeStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "public"."CourseOutboxNotice" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "roundId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "kind" "public"."CourseNoticeKind" NOT NULL,
    "status" "public"."CourseNoticeStatus" NOT NULL DEFAULT 'PENDING',
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "CourseOutboxNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CourseOutboxNotice_roundId_revision_membershipId_kind_key" ON "public"."CourseOutboxNotice"("roundId", "revision", "membershipId", "kind");

-- CreateIndex
CREATE INDEX "CourseOutboxNotice_status_idx" ON "public"."CourseOutboxNotice"("status");

-- AddForeignKey
ALTER TABLE "public"."CourseOutboxNotice" ADD CONSTRAINT "CourseOutboxNotice_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseOutboxNotice" ADD CONSTRAINT "CourseOutboxNotice_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "public"."PhaseSchedulingRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseOutboxNotice" ADD CONSTRAINT "CourseOutboxNotice_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;
