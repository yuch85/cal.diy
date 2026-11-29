import { z } from "zod";

export const ZOpenPhaseInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
});

export type TOpenPhaseInputSchema = z.infer<typeof ZOpenPhaseInputSchema>;
