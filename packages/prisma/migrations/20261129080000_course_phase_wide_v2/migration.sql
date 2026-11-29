-- CreateEnum
CREATE TYPE "public"."PhaseRoundState" AS ENUM ('COLLECTING', 'COMMON_FOUND', 'CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "public"."AvailabilitySlot" AS ENUM ('AM', 'PM');

-- CreateEnum
CREATE TYPE "public"."TimeProposalState" AS ENUM ('PROPOSED', 'ACCEPTED', 'DECLINED', 'WITHDRAWN');

-- DropForeignKey
ALTER TABLE "public"."LessonAvailability" DROP CONSTRAINT "LessonAvailability_lessonId_fkey";

-- DropForeignKey
ALTER TABLE "public"."LessonAvailability" DROP CONSTRAINT "LessonAvailability_userId_fkey";

-- DropForeignKey
ALTER TABLE "public"."LessonSchedule" DROP CONSTRAINT "LessonSchedule_lessonId_fkey";

-- DropForeignKey
ALTER TABLE "public"."LessonSchedule" DROP CONSTRAINT "LessonSchedule_lockedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "public"."LessonAttendanceChoice" DROP CONSTRAINT "LessonAttendanceChoice_userId_fkey";

-- DropIndex
DROP INDEX "public"."LessonAttendanceChoice_lessonId_userId_key";

-- AlterTable
ALTER TABLE "public"."CourseMembership" ADD COLUMN     "displayName" TEXT NOT NULL,
ADD COLUMN     "email" TEXT,
ALTER COLUMN "userId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "public"."LessonAttendanceChoice" DROP COLUMN "userId",
ADD COLUMN     "membershipId" INTEGER NOT NULL;

-- DropTable
DROP TABLE "public"."LessonAvailability";

-- DropTable
DROP TABLE "public"."LessonSchedule";

-- DropEnum
DROP TYPE "public"."LessonScheduleState";

-- CreateTable
CREATE TABLE "public"."CoursePhaseOpening" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "phase" "public"."CoursePhase" NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedById" INTEGER NOT NULL,

    CONSTRAINT "CoursePhaseOpening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PhaseSchedulingRound" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "phase" "public"."CoursePhase" NOT NULL,
    "state" "public"."PhaseRoundState" NOT NULL DEFAULT 'COLLECTING',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhaseSchedulingRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PhaseAvailability" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "phase" "public"."CoursePhase" NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "date" DATE NOT NULL,
    "slot" "public"."AvailabilitySlot" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhaseAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PhaseTimeProposal" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "phase" "public"."CoursePhase" NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "startTime" TIME NOT NULL,
    "endTime" TIME NOT NULL,
    "state" "public"."TimeProposalState" NOT NULL DEFAULT 'PROPOSED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhaseTimeProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."PhaseTimeProposalResponse" (
    "id" SERIAL NOT NULL,
    "proposalId" INTEGER NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "available" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhaseTimeProposalResponse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."LessonAssignment" (
    "id" SERIAL NOT NULL,
    "lessonId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "startTime" TIME NOT NULL,
    "endTime" TIME NOT NULL,
    "assignedById" INTEGER NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LessonAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."LessonRequiredAttendee" (
    "id" SERIAL NOT NULL,
    "lessonId" INTEGER NOT NULL,
    "membershipId" INTEGER NOT NULL,

    CONSTRAINT "LessonRequiredAttendee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CourseParticipantLink" (
    "id" SERIAL NOT NULL,
    "membershipId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourseParticipantLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CoursePhaseOpening_cohortId_phase_key" ON "public"."CoursePhaseOpening"("cohortId", "phase");

-- CreateIndex
CREATE UNIQUE INDEX "PhaseSchedulingRound_cohortId_phase_key" ON "public"."PhaseSchedulingRound"("cohortId", "phase");

-- CreateIndex
CREATE INDEX "PhaseAvailability_cohortId_phase_date_idx" ON "public"."PhaseAvailability"("cohortId", "phase", "date");

-- CreateIndex
CREATE UNIQUE INDEX "PhaseAvailability_cohortId_phase_membershipId_revision_date_key" ON "public"."PhaseAvailability"("cohortId", "phase", "membershipId", "revision", "date", "slot");

-- CreateIndex
CREATE INDEX "PhaseTimeProposal_cohortId_phase_revision_idx" ON "public"."PhaseTimeProposal"("cohortId", "phase", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "PhaseTimeProposalResponse_proposalId_membershipId_key" ON "public"."PhaseTimeProposalResponse"("proposalId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "LessonAssignment_lessonId_key" ON "public"."LessonAssignment"("lessonId");

-- CreateIndex
CREATE UNIQUE INDEX "LessonRequiredAttendee_lessonId_membershipId_key" ON "public"."LessonRequiredAttendee"("lessonId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "CourseParticipantLink_tokenHash_key" ON "public"."CourseParticipantLink"("tokenHash");

-- CreateIndex
CREATE INDEX "CourseParticipantLink_membershipId_idx" ON "public"."CourseParticipantLink"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "LessonAttendanceChoice_lessonId_membershipId_key" ON "public"."LessonAttendanceChoice"("lessonId", "membershipId");

-- AddForeignKey
ALTER TABLE "public"."CoursePhaseOpening" ADD CONSTRAINT "CoursePhaseOpening_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CoursePhaseOpening" ADD CONSTRAINT "CoursePhaseOpening_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PhaseSchedulingRound" ADD CONSTRAINT "PhaseSchedulingRound_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PhaseAvailability" ADD CONSTRAINT "PhaseAvailability_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PhaseAvailability" ADD CONSTRAINT "PhaseAvailability_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PhaseTimeProposal" ADD CONSTRAINT "PhaseTimeProposal_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PhaseTimeProposal" ADD CONSTRAINT "PhaseTimeProposal_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PhaseTimeProposalResponse" ADD CONSTRAINT "PhaseTimeProposalResponse_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "public"."PhaseTimeProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."PhaseTimeProposalResponse" ADD CONSTRAINT "PhaseTimeProposalResponse_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAssignment" ADD CONSTRAINT "LessonAssignment_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "public"."CourseLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAssignment" ADD CONSTRAINT "LessonAssignment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonRequiredAttendee" ADD CONSTRAINT "LessonRequiredAttendee_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "public"."CourseLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonRequiredAttendee" ADD CONSTRAINT "LessonRequiredAttendee_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseParticipantLink" ADD CONSTRAINT "CourseParticipantLink_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAttendanceChoice" ADD CONSTRAINT "LessonAttendanceChoice_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

