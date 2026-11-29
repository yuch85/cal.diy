import { z } from "zod";

export const ZListForPhaseInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
});
export type TListForPhaseInputSchema = z.infer<typeof ZListForPhaseInputSchema>;
