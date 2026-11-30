import { z } from "zod";

// Delete a course item: instructors can remove events and lessons from
// the teaching order, and deleting also removes the item from what the
// scheduler counts. What may be deleted is a state decision, not a UI
// hint; see guardLessonDelete.
export const ZDeleteLessonInputSchema = z.object({
  lessonId: z.number().int(),
});

export type TDeleteLessonInputSchema = z.infer<typeof ZDeleteLessonInputSchema>;
