import { z } from "zod";

export const ZParticipantTokenInputSchema = z.object({
  token: z.string().min(1),
});
export type TParticipantTokenInputSchema = z.infer<typeof ZParticipantTokenInputSchema>;

const availabilityMark = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot: z.enum(["AM", "PM"]),
});
const availabilityChange = z.object({ ...availabilityMark.shape, op: z.enum(["add", "remove"]) });
export const ZParticipantSetAvailabilityInputSchema = z
  .object({
    token: z.string().min(1),
    phase: z.enum(["BASIC", "ADVANCED"]).optional(),
    marks: z.array(availabilityMark).max(200).optional(),
    changes: z.array(availabilityChange).max(400).optional(),
  })
  .refine((input) => (input.changes != null) !== (input.phase != null && input.marks != null), {
    message: "Provide either changes or a legacy phase and marks set",
  });
export type TParticipantSetAvailabilityInputSchema = z.infer<typeof ZParticipantSetAvailabilityInputSchema>;

export const ZParticipantRespondToProposalInputSchema = z.object({
  token: z.string().min(1),
  proposalId: z.number().int(),
  available: z.boolean(),
});
export type TParticipantRespondToProposalInputSchema = z.infer<
  typeof ZParticipantRespondToProposalInputSchema
>;

export const ZParticipantSetEmailInputSchema = z.object({
  token: z.string().min(1),
  email: z.string().email(),
});
export type TParticipantSetEmailInputSchema = z.infer<typeof ZParticipantSetEmailInputSchema>;

// Confirm carries the address the participant saw and clicked on, so
// the write can compare-and-set: if the saved address changed since
// the page loaded, the confirmation must not land on an address the
// participant never saw.
export const ZParticipantConfirmEmailInputSchema = z.object({
  token: z.string().min(1),
  email: z.string().email(),
});
export type TParticipantConfirmEmailInputSchema = z.infer<typeof ZParticipantConfirmEmailInputSchema>;
