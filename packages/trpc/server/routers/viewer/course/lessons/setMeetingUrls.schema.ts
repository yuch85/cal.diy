import { z } from "zod";

// Opaque meeting link: only http(s), no credentials in the URL, bounded
// length. The portal never creates or opens meetings (ADR-13).
export const ZMeetingUrl = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((u) => {
    try {
      const url = new URL(u);
      return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Must be an http(s) link without a username or password");

export const ZSetMeetingUrlsInputSchema = z.object({
  cohortId: z.number().int(),
  // EXPLICIT selection only: exactly these lessons change, nothing is
  // inherited by phase or cohort, unselected lessons are never touched.
  lessonIds: z.array(z.number().int()).min(1).max(100),
  // A link sets it on every selected lesson; null clears it on them.
  meetingUrl: ZMeetingUrl.nullable(),
});

export type TSetMeetingUrlsInputSchema = z.infer<typeof ZSetMeetingUrlsInputSchema>;
