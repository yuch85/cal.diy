import { prisma } from "@calcom/prisma";

// Current wall-clock in the cohort's timezone. Used to validate that
// anything newly scheduled or proposed starts in the FUTURE (review
// finding, 29 Nov 2026: past-date proposals/assignments were
// reachable). Never used to infer whether a past session was held.
export async function nowInCohort(
  cohortId: number,
  db: Pick<typeof prisma, "courseCohort"> = prisma
): Promise<{ timezone: string; date: string; minutes: number }> {
  const cohort = await db.courseCohort.findUnique({ where: { id: cohortId }, select: { timezone: true } });
  const timezone = cohort?.timezone ?? "Asia/Singapore";
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
  const [h, m] = hm.split(":").map(Number);
  return { timezone, date, minutes: h * 60 + m };
}

// Ordering key ("YYYY-MM-DD HHMM") for an instant, comparable with
// assignmentOrderKey and the solver's order keys.
export function instantOrderKey(date: string, minutes: number): string {
  return `${date} ${String(minutes).padStart(4, "0")}`;
}
