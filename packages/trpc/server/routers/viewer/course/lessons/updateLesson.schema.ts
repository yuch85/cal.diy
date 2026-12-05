import { z } from "zod";

// Edit a course item's title and/or duration (the course schedule page).
// Order is not editable here. At least one field must be given.
export const ZUpdateLessonInputSchema = z
  .object({
    lessonId: z.number().int(),
    title: z.string().min(1).max(200).optional(),
    // Minutes, mirrors EventType.length.
    length: z.number().int().min(5).max(24 * 60).optional(),
  })
  .refine((v) => v.title !== undefined || v.length !== undefined, { message: "Give a title or a length to change" });

export type TUpdateLessonInputSchema = z.infer<typeof ZUpdateLessonInputSchema>;
