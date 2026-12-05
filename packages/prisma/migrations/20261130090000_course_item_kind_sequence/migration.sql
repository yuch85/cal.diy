-- CreateEnum
CREATE TYPE "CourseItemKind" AS ENUM ('LESSON', 'EVENT');

-- AlterTable: additive, existing rows become LESSON with sequence = position
ALTER TABLE "CourseLesson" ADD COLUMN "kind" "CourseItemKind" NOT NULL DEFAULT 'LESSON';
ALTER TABLE "CourseLesson" ADD COLUMN "sequence" DOUBLE PRECISION NOT NULL DEFAULT 0;
UPDATE "CourseLesson" SET "sequence" = "position";
