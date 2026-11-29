import { z } from "zod";

export const ZPreviewNoticesInputSchema = z.object({ cohortId: z.number().int().positive() });
export type TPreviewNoticesInputSchema = z.infer<typeof ZPreviewNoticesInputSchema>;
