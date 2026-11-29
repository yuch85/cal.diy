import { z } from "zod";

export const ZListForLessonInputSchema = z.object({
  lessonId: z.number().int(),
});

export type TListForLessonInputSchema = z.infer<typeof ZListForLessonInputSchema>;
