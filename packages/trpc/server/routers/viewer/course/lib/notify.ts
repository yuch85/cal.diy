// Renders outbox notices into plain-text emails. Pure: no DB, no sends.
// Wording constraints from YC (29 Nov 2026, WhatsApp): everyone - students,
// instructor and observers - is emailed when a schedule is re-polled and
// when dates are finalized; one consolidated notice per change, never a
// drip (anti-spam). The personal portal link is minted per recipient at
// dispatch; the renderer only places it.

export type NoticePayload = {
  phase: "BASIC" | "ADVANCED";
  repoll?: boolean;
  upcoming?: { lessonId: number; position: number; sequence?: number; kind?: "LESSON" | "EVENT"; title: string; date: string; startMin: number; endMin: number }[];
  heldCount?: number;
  cancelled?: { position: number; sequence?: number; kind?: "LESSON" | "EVENT"; title: string }[];
};

export type RenderContext = {
  recipientName: string;
  cohortName: string;
  timezone: string;
  link: string;
};

export type RenderedEmail = { subject: string; text: string };

const PHASE_LABEL: Record<string, string> = { BASIC: "Basic", ADVANCED: "Advanced" };

export const fmtMin = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function renderNoticeEmail(kind: "ROUND_OPEN" | "CONFIRM_SUMMARY", payload: NoticePayload, c: RenderContext): RenderedEmail {
  const phase = PHASE_LABEL[payload.phase] ?? payload.phase;
  if (kind === "ROUND_OPEN") {
    return {
      subject: `${c.cohortName}: ${phase} phase - new availability needed`,
      text: [
        `Hello ${c.recipientName},`,
        "",
        `The ${phase} phase schedule for ${c.cohortName} is being re-planned, so we are collecting everyone's availability again.`,
        "Your current confirmed dates stay in place until a replacement set is confirmed.",
        "",
        `Please mark the dates you can make (${c.timezone}):`,
        c.link,
        "",
        "This is the only notice for this change - you will get one summary once the new dates are confirmed.",
      ].join("\n"),
    };
  }
  const lines = [
    `Hello ${c.recipientName},`,
    "",
    `The ${phase} phase dates for ${c.cohortName} are confirmed (all times ${c.timezone}):`,
    "",
  ];
  const ord = (x: { position: number; sequence?: number }) => x.sequence ?? x.position;
  const upcoming = [...(payload.upcoming ?? [])].sort((a, b) =>
    ord(a) !== ord(b) ? ord(a) - ord(b) : a.date < b.date ? -1 : a.date > b.date ? 1 : a.startMin - b.startMin
  );
  for (const u of upcoming) {
    lines.push(`${u.kind === "EVENT" ? "" : `Day ${u.position}: `}${u.title} - ${u.date}, ${fmtMin(u.startMin)}-${fmtMin(u.endMin)}`);
  }
  if (payload.heldCount && payload.heldCount > 0) {
    lines.push("", `${payload.heldCount} session(s) already delivered earlier in this phase.`);
  }
  const cancelled = [...(payload.cancelled ?? [])].sort((a, b) => ord(a) - ord(b));
  if (cancelled.length > 0) {
    lines.push("", `No longer scheduled: ${cancelled.map((x) => (x.kind === "EVENT" ? x.title : `Day ${x.position} (${x.title})`)).join(", ")}.`);
  }
  lines.push("", `Your calendar page: ${c.link}`);
  return { subject: `${c.cohortName}: ${phase} phase dates confirmed`, text: lines.join("\n") };
}
