-- AlterTable
ALTER TABLE "public"."CourseOutboxNotice" ADD COLUMN "participantLinkId" INTEGER;

-- AddForeignKey
ALTER TABLE "public"."CourseOutboxNotice" ADD CONSTRAINT "CourseOutboxNotice_participantLinkId_fkey" FOREIGN KEY ("participantLinkId") REFERENCES "public"."CourseParticipantLink"("id") ON DELETE SET NULL ON UPDATE CASCADE;
