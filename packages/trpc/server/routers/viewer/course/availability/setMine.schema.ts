import { z } from "zod";

const mark = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), slot: z.enum(["AM", "PM"]) });
const change = z.object({ ...mark.shape, op: z.enum(["add", "remove"]) });

export const ZSetMineInputSchema = z
  .object({
    cohortId: z.number().int(),
    // Legacy per-phase full-set save retained during the single-grid API transition.
    phase: z.enum(["BASIC", "ADVANCED"]).optional(),
    marks: z.array(mark).max(200).optional(),
    changes: z.array(change).max(400).optional(),
  })
  .refine((input) => (input.changes != null) !== (input.phase != null && input.marks != null), {
    message: "Provide either changes or a legacy phase and marks set",
  });
export type TSetMineInputSchema = z.infer<typeof ZSetMineInputSchema>;
