import { z } from "zod";

export const ZListParticipantsInputSchema = z.object({
  cohortId: z.number().int(),
});
export type TListParticipantsInputSchema = z.infer<typeof ZListParticipantsInputSchema>;
