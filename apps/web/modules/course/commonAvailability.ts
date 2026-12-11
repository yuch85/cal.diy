export type Phase = "BASIC" | "ADVANCED";
export type CoursePhaseState = "COLLECTING" | "COMMON_FOUND" | "CONFIRMED" | "CANCELLED";
export type Slot = "AM" | "PM";
export type ParticipantMark = { date: string; slot: Slot };
export type PhaseParticipant = {
  membershipId: number;
  displayName: string;
  role: "STUDENT" | "INSTRUCTOR" | "OBSERVER";
  marks: ParticipantMark[];
};
export type PhaseBoard = {
  participants: PhaseParticipant[];
};
export type DateAvailability = {
  date: string;
  AM: string[];
  PM: string[];
  common: Slot[];
};

// Common slots follow the scheduler's default rule: every student and the
// instructor must mark the same date and slot. Observers are shown in the
// participant lists but constrain only lessons where they are required.
export function buildDateAvailability(dates: string[], board?: PhaseBoard): DateAvailability[] {
  const participants = board?.participants ?? [];
  const compulsory = participants.filter((p) => p.role === "STUDENT" || p.role === "INSTRUCTOR");
  return dates.map((date) => {
    const AM = participants
      .filter((p) => p.marks.some((m) => m.date === date && m.slot === "AM"))
      .map((p) => p.displayName);
    const PM = participants
      .filter((p) => p.marks.some((m) => m.date === date && m.slot === "PM"))
      .map((p) => p.displayName);
    const common: Slot[] = [];
    if (compulsory.length > 0) {
      if (compulsory.every((p) => p.marks.some((m) => m.date === date && m.slot === "AM"))) common.push("AM");
      if (compulsory.every((p) => p.marks.some((m) => m.date === date && m.slot === "PM"))) common.push("PM");
    }
    return { date, AM, PM, common };
  });
}
