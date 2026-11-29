import { z } from "zod";

export const ZMyDashboardInputSchema = z.object({
  cohortId: z.number().int(),
});

export type TMyDashboardInputSchema = z.infer<typeof ZMyDashboardInputSchema>;
