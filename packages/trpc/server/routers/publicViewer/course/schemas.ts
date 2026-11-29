import { z } from "zod";

export const ZParticipantTokenInputSchema = z.object({
  token: z.string().min(1),
});
export type TParticipantTokenInputSchema = z.infer<typeof ZParticipantTokenInputSchema>;

export const ZParticipantSetAvailabilityInputSchema = z.object({
  token: z.string().min(1),
  lessonId: z.number().int(),
  windows: z
    .array(
      z.object({
        // YYYY-MM-DD, wall-clock in the cohort timezone.
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        // HH:MM, wall-clock; both null means the whole day.
        startTime: z.string().regex(/^\d{2}:\d{2}$/).nullish(),
        endTime: z.string().regex(/^\d{2}:\d{2}$/).nullish(),
      })
    )
    .max(100),
});
export type TParticipantSetAvailabilityInputSchema = z.infer<typeof ZParticipantSetAvailabilityInputSchema>;
