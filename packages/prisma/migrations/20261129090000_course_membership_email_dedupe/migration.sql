-- CreateIndex
CREATE UNIQUE INDEX "CourseMembership_cohortId_email_role_key" ON "public"."CourseMembership"("cohortId", "email", "role");

