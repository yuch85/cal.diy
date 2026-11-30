import { z } from "zod";

// Delete a course item (YC, 30 Nov 2026: "I should also be able to delete
// events eg lessons"). Deleting removes the item from the teaching order
// and from what the scheduler counts. What may be deleted is a state
// decision, not a UI hint; see guardLessonDelete.
export const ZDeleteLessonInputSchema = z.object({
  lessonId: z.number().int(),
});

export type TDeleteLessonInputSchema = z.infer<typeof ZDeleteLessonInputSchema>;
