import { z } from "zod";

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

const windowSchema = z
  .object({
    // YYYY-MM-DD, wall-clock in the cohort timezone.
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    // HH:MM, wall-clock in the cohort timezone. Both absent = whole day.
    startTime: z.string().regex(timePattern).optional(),
    endTime: z.string().regex(timePattern).optional(),
  })
  .refine((w) => (w.startTime == null) === (w.endTime == null), {
    message: "startTime and endTime must be provided together",
  })
  .refine((w) => w.startTime == null || w.startTime < (w.endTime as string), {
    message: "startTime must be before endTime",
  });

export const ZSetMineInputSchema = z.object({
  lessonId: z.number().int(),
  // Replace-all for this participant on this lesson (current revision).
  windows: z.array(windowSchema).max(100),
});

export type TSetMineInputSchema = z.infer<typeof ZSetMineInputSchema>;
