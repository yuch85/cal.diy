-- CreateTable
CREATE TABLE "public"."PhaseOfferedDate" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "phase" "public"."CoursePhase" NOT NULL,
    "date" DATE NOT NULL,

    CONSTRAINT "PhaseOfferedDate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PhaseOfferedDate_cohortId_phase_date_key" ON "public"."PhaseOfferedDate"("cohortId", "phase", "date");

-- AddForeignKey
ALTER TABLE "public"."PhaseOfferedDate" ADD CONSTRAINT "PhaseOfferedDate_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;
