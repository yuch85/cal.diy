import { z } from "zod";

export const ZAddParticipantsInputSchema = z.object({
  cohortId: z.number().int(),
  participants: z
    .array(
      z.object({
        displayName: z.string().min(1),
        // Optional contact email; dedupe key for account-less
        // participants.
        email: z.string().email().optional(),
        role: z.enum(["STUDENT", "OBSERVER"]),
      })
    )
    .min(1)
    .max(100),
});
export type TAddParticipantsInputSchema = z.infer<typeof ZAddParticipantsInputSchema>;
