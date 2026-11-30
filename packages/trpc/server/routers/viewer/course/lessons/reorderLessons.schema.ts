import { z } from "zod";

// Reorder the teaching order within one phase (YC, 30 Nov 2026: the course
// schedule list is the source of truth for the course, so its order must be
// editable). The client sends the full desired order for the phase; the
// server validates it against the current items and rewrites sequence keys
// only - never titles, lengths or assignments.
export const ZReorderLessonsInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
  // Every item of the phase exactly once, in the desired teaching order.
  lessonIds: z.array(z.number().int()).min(1).max(200),
});

export type TReorderLessonsInputSchema = z.infer<typeof ZReorderLessonsInputSchema>;
