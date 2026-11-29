-- CreateEnum
CREATE TYPE "public"."CoursePhase" AS ENUM ('BASIC', 'ADVANCED');

-- CreateEnum
CREATE TYPE "public"."CourseRole" AS ENUM ('STUDENT', 'INSTRUCTOR', 'OBSERVER');

-- CreateEnum
CREATE TYPE "public"."LessonModePolicy" AS ENUM ('PHYSICAL_ONLY', 'ONLINE_ONLY', 'EITHER');

-- CreateEnum
CREATE TYPE "public"."LessonScheduleState" AS ENUM ('COLLECTING', 'COMMON_FOUND', 'LOCKED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "public"."LessonAttendanceMode" AS ENUM ('PHYSICAL', 'ONLINE');

-- CreateTable
CREATE TABLE "public"."CourseCohort" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Singapore',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourseCohort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CourseMembership" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "role" "public"."CourseRole" NOT NULL,

    CONSTRAINT "CourseMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CourseLesson" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "phase" "public"."CoursePhase" NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "length" INTEGER NOT NULL,
    "modePolicy" "public"."LessonModePolicy" NOT NULL DEFAULT 'EITHER',
    "instructorId" INTEGER NOT NULL,
    "bookingId" INTEGER,

    CONSTRAINT "CourseLesson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."LessonAvailability" (
    "id" SERIAL NOT NULL,
    "lessonId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "startTime" TIME,
    "endTime" TIME,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LessonAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."LessonSchedule" (
    "id" SERIAL NOT NULL,
    "lessonId" INTEGER NOT NULL,
    "state" "public"."LessonScheduleState" NOT NULL DEFAULT 'COLLECTING',
    "lockedDate" DATE,
    "lockedStartTime" TIME,
    "lockedEndTime" TIME,
    "lockedByUserId" INTEGER,
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LessonSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."LessonAttendanceChoice" (
    "id" SERIAL NOT NULL,
    "lessonId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "mode" "public"."LessonAttendanceMode" NOT NULL,

    CONSTRAINT "LessonAttendanceChoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CourseMembership_userId_idx" ON "public"."CourseMembership"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CourseMembership_cohortId_userId_role_key" ON "public"."CourseMembership"("cohortId", "userId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "CourseLesson_bookingId_key" ON "public"."CourseLesson"("bookingId");

-- CreateIndex
CREATE INDEX "CourseLesson_instructorId_idx" ON "public"."CourseLesson"("instructorId");

-- CreateIndex
CREATE UNIQUE INDEX "CourseLesson_cohortId_phase_position_key" ON "public"."CourseLesson"("cohortId", "phase", "position");

-- CreateIndex
CREATE INDEX "LessonAvailability_lessonId_date_idx" ON "public"."LessonAvailability"("lessonId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "LessonAvailability_lessonId_userId_date_startTime_key" ON "public"."LessonAvailability"("lessonId", "userId", "date", "startTime");

-- CreateIndex
CREATE UNIQUE INDEX "LessonSchedule_lessonId_key" ON "public"."LessonSchedule"("lessonId");

-- CreateIndex
CREATE UNIQUE INDEX "LessonAttendanceChoice_lessonId_userId_key" ON "public"."LessonAttendanceChoice"("lessonId", "userId");

-- AddForeignKey
ALTER TABLE "public"."CourseMembership" ADD CONSTRAINT "CourseMembership_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseMembership" ADD CONSTRAINT "CourseMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseLesson" ADD CONSTRAINT "CourseLesson_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseLesson" ADD CONSTRAINT "CourseLesson_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CourseLesson" ADD CONSTRAINT "CourseLesson_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "public"."Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAvailability" ADD CONSTRAINT "LessonAvailability_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "public"."CourseLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAvailability" ADD CONSTRAINT "LessonAvailability_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonSchedule" ADD CONSTRAINT "LessonSchedule_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "public"."CourseLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonSchedule" ADD CONSTRAINT "LessonSchedule_lockedByUserId_fkey" FOREIGN KEY ("lockedByUserId") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAttendanceChoice" ADD CONSTRAINT "LessonAttendanceChoice_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "public"."CourseLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LessonAttendanceChoice" ADD CONSTRAINT "LessonAttendanceChoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

