-- CreateEnum
CREATE TYPE "public"."LessonAssignmentStatus" AS ENUM ('SCHEDULED', 'HELD', 'CANCELLED');

-- AlterTable
ALTER TABLE "public"."LessonAssignment" ADD COLUMN     "status" "public"."LessonAssignmentStatus" NOT NULL DEFAULT 'SCHEDULED';
