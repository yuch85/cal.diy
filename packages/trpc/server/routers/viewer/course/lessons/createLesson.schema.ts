import { z } from "zod";

export const ZCreateLessonInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
  // Lesson index within the phase, e.g. Basic 1-5, Advanced 1-8.
  position: z.number().int().min(1).max(100),
  title: z.string().min(1).max(200),
  // Duration in minutes, mirrors EventType.length.
  length: z.number().int().min(5).max(24 * 60),
  modePolicy: z.enum(["PHYSICAL_ONLY", "ONLINE_ONLY", "EITHER"]).optional(),
});

export type TCreateLessonInputSchema = z.infer<typeof ZCreateLessonInputSchema>;
