import { z } from "zod";

export const ZSetRequiredAttendeesInputSchema = z.object({
  lessonId: z.number().int(),
  // Memberships (must be OBSERVER role in the lesson's cohort) whose
  // availability blocks this lesson's common-date intersection.
  membershipIds: z.array(z.number().int()).max(200),
});

export type TSetRequiredAttendeesInputSchema = z.infer<typeof ZSetRequiredAttendeesInputSchema>;
