import { z } from "zod";

// A course item is a numbered LESSON (default, unchanged) or an EVENT
// (clinic, presentation, review ...) placed anywhere in the teaching order.
// An EVENT must say where it goes (placeAfterLessonId, null = first in the
// phase) and who it is for (audience). The only audience supported today is
// every student plus the instructor, the same as a lesson; stating it is
// required so an event is never compulsory by accident. Required observers
// are chosen afterwards with lessons.setRequiredAttendees, as for lessons.
export const ZCreateLessonInputSchema = z
  .object({
    cohortId: z.number().int(),
    phase: z.enum(["BASIC", "ADVANCED"]),
    kind: z.enum(["LESSON", "EVENT"]).default("LESSON"),
    // LESSON: index within the phase, e.g. Basic 1-5, Advanced 1-8. Ignored
    // for an EVENT (it gets an internal id that is never shown).
    position: z.number().int().min(1).max(100).optional(),
    title: z.string().min(1).max(200),
    // Duration in minutes, mirrors EventType.length.
    length: z.number().int().min(5).max(24 * 60),
    modePolicy: z.enum(["PHYSICAL_ONLY", "ONLINE_ONLY", "EITHER"]).optional(),
    // EVENT only.
    placeAfterLessonId: z.number().int().nullable().optional(),
    audience: z.literal("ALL_STUDENTS_AND_INSTRUCTOR").optional(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "LESSON") {
      if (v.position === undefined) ctx.addIssue({ code: "custom", path: ["position"], message: "position is required for a LESSON" });
      if (v.placeAfterLessonId !== undefined || v.audience !== undefined) {
        ctx.addIssue({ code: "custom", path: ["kind"], message: "placeAfterLessonId and audience apply to an EVENT only" });
      }
    } else {
      if (v.placeAfterLessonId === undefined) {
        ctx.addIssue({ code: "custom", path: ["placeAfterLessonId"], message: "placeAfterLessonId is required for an EVENT (null = first)" });
      }
      if (v.audience !== "ALL_STUDENTS_AND_INSTRUCTOR") {
        ctx.addIssue({ code: "custom", path: ["audience"], message: "audience must be stated for an EVENT" });
      }
      if (v.position !== undefined) ctx.addIssue({ code: "custom", path: ["position"], message: "an EVENT has no position" });
    }
  });

export type TCreateLessonInputSchema = z.infer<typeof ZCreateLessonInputSchema>;
