-- CreateTable
CREATE TABLE "public"."CoursePhaseOpening" (
    "id" SERIAL NOT NULL,
    "cohortId" INTEGER NOT NULL,
    "phase" "public"."CoursePhase" NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedById" INTEGER NOT NULL,

    CONSTRAINT "CoursePhaseOpening_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CoursePhaseOpening_cohortId_phase_key" ON "public"."CoursePhaseOpening"("cohortId", "phase");

-- AddForeignKey
ALTER TABLE "public"."CoursePhaseOpening" ADD CONSTRAINT "CoursePhaseOpening_cohortId_fkey" FOREIGN KEY ("cohortId") REFERENCES "public"."CourseCohort"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CoursePhaseOpening" ADD CONSTRAINT "CoursePhaseOpening_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

