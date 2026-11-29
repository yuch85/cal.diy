import { z } from "zod";

export const ZRequestRescheduleInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
});
export type TRequestRescheduleInputSchema = z.infer<typeof ZRequestRescheduleInputSchema>;

export const ZProposeTimeInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // HH:MM wall-clock in the cohort timezone.
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
});
export type TProposeTimeInputSchema = z.infer<typeof ZProposeTimeInputSchema>;

export const ZRespondToProposalInputSchema = z.object({
  proposalId: z.number().int(),
  available: z.boolean(),
});
export type TRespondToProposalInputSchema = z.infer<typeof ZRespondToProposalInputSchema>;

export const ZDecideProposalInputSchema = z.object({
  proposalId: z.number().int(),
  decision: z.enum(["ACCEPTED", "DECLINED", "WITHDRAWN"]),
});
export type TDecideProposalInputSchema = z.infer<typeof ZDecideProposalInputSchema>;

export const ZProposeScheduleInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
});
export type TProposeScheduleInputSchema = z.infer<typeof ZProposeScheduleInputSchema>;

export const ZConfirmScheduleInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
  // Explicit admin override (YC, 29 Nov 2026: "that's a default proposal
  // in principle I can reschedule it to same day"). When omitted, the
  // solver's default proposal (separate days) is confirmed as computed.
  // When given, must cover every lesson of the phase exactly once, in
  // chronological teaching order, each slot inside the common pool and
  // feasible for that lesson's required observers.
  slots: z
    .array(
      z
        .object({
          lessonId: z.number().int(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          // Standard block, OR an accepted custom-time proposal at its
          // exact time (never both). A proposal entry keeps its consent
          // chain: required observers must have confirmed THAT proposal,
          // and it is schedulable only because every compulsory attendee
          // already confirmed the exact time.
          slot: z.enum(["AM", "PM"]).optional(),
          proposalId: z.number().int().optional(),
        })
        .refine((s) => (s.slot == null) !== (s.proposalId == null), {
          message: "Give exactly one of slot (AM/PM) or proposalId (accepted custom-time proposal)",
        })
    )
    .optional(),
  // Required when slots places two sessions on the same date; makes the
  // override explicit rather than accidental.
  allowSameDay: z.boolean().optional(),
  // Hash returned by proposeSchedule. Confirms the exact set the
  // instructor reviewed; if responses changed since, the recomputed set
  // differs and confirmation fails instead of silently swapping dates.
  // Required unless an explicit slots override is given.
  proposalHash: z.string().optional(),
});
export type TConfirmScheduleInputSchema = z.infer<typeof ZConfirmScheduleInputSchema>;
