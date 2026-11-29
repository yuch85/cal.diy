-- DropForeignKey
ALTER TABLE "public"."LessonAvailability" DROP CONSTRAINT "LessonAvailability_userId_fkey";

-- DropForeignKey
ALTER TABLE "public"."LessonAttendanceChoice" DROP CONSTRAINT "LessonAttendanceChoice_userId_fkey";

-- DropIndex
DROP INDEX "public"."LessonAvailability_lessonId_userId_date_startTime_key";

-- DropIndex
DROP INDEX "public"."LessonAttendanceChoice_lessonId_userId_key";

-- AlterTable
ALTER TABLE "public"."CourseMembership" ADD COLUMN     "displayName" TEXT NOT NULL,
ADD COLUMN     "email" TEXT,
ALTER COLUMN "userId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "public"."LessonAvailability" DROP COLUMN "userId",
ADD COLUMN     "membershipId" INTEGER NOT NULL;

-- AlterTable
ALTER TABLE "public"."LessonAttendanceChoice" DROP COLUMN "userId",
ADD COLUMN     "membershipId" INTEGER NOT NULL;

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

-- CreateTable
CREATE TABLE "public"."LessonRequiredAttendee" (
    "id" SERIAL NOT NULL,
    "lessonId" INTEGER NOT NULL,
    "membershipId" INTEGER NOT NULL,

    CONSTRAINT "LessonRequiredAttendee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CourseParticipantLink_tokenHash_key" ON "public"."CourseParticipantLink"("tokenHash");

-- CreateIndex
CREATE INDEX "CourseParticipantLink_membershipId_idx" ON "public"."CourseParticipantLink"("membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "LessonRequiredAttendee_lessonId_membershipId_key" ON "public"."LessonRequiredAttendee"("lessonId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "LessonAvailability_lessonId_membershipId_date_startTime_key" ON "public"."LessonAvailability"("lessonId", "membershipId", "date", "startTime");

-- CreateIndex
CREATE UNIQUE INDEX "LessonAttendanceChoice_lessonId_membershipId_key" ON "public"."LessonAttendanceChoice"("lessonId", "membershipId");

-- AddForeignKey
ALTER TABLE "public"."LessonAvailability" ADD CONSTRAINT "LessonAvailability_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAttendanceChoice" ADD CONSTRAINT "LessonAttendanceChoice_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseParticipantLink" ADD CONSTRAINT "CourseParticipantLink_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonRequiredAttendee" ADD CONSTRAINT "LessonRequiredAttendee_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "public"."CourseLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonRequiredAttendee" ADD CONSTRAINT "LessonRequiredAttendee_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "public"."CourseMembership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

