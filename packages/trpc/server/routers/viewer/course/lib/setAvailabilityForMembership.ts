import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

export type AvailabilityWindowInput = {
  // YYYY-MM-DD, wall-clock in the cohort timezone.
  date: string;
  // HH:MM, wall-clock in the cohort timezone. Both null means the whole day.
  startTime?: string | null;
  endTime?: string | null;
};

export function dateToDbDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function timeToDbTime(time: string): Date {
  const [h, m] = time.split(":").map(Number);
  return new Date(Date.UTC(1970, 0, 1, h, m));
}

// Replace-all semantics for one participant's availability on one lesson,
// scoped to the CURRENT schedule revision: marks from older revisions are
// preserved for audit and never touched here.
// Invariants enforced here (the DB unique index cannot, because Postgres
// treats NULLs as distinct):
// - at most one whole-day row per (lesson, membership, revision, date)
// - a whole-day row is exclusive with timed windows on the same date
export async function setAvailabilityForMembership({
  lessonId,
  membershipId,
  revision,
  windows,
}: {
  lessonId: number;
  membershipId: number;
  revision: number;
  windows: AvailabilityWindowInput[];
}) {
  const byDate = new Map<string, AvailabilityWindowInput[]>();
  for (const w of windows) {
    const list = byDate.get(w.date) ?? [];
    list.push(w);
    byDate.set(w.date, list);
  }
  for (const [date, dayWindows] of byDate) {
    const wholeDay = dayWindows.filter((w) => w.startTime == null);
    if (wholeDay.length > 1 || (wholeDay.length === 1 && dayWindows.length > 1)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Date ${date}: a whole-day mark cannot be combined with timed windows`,
      });
    }
  }

  const rows = windows.map((w) => ({
    lessonId,
    membershipId,
    revision,
    date: dateToDbDate(w.date),
    startTime: w.startTime ? timeToDbTime(w.startTime) : null,
    endTime: w.endTime ? timeToDbTime(w.endTime) : null,
  }));

  await prisma.$transaction([
    prisma.lessonAvailability.deleteMany({ where: { lessonId, membershipId, revision } }),
    prisma.lessonAvailability.createMany({ data: rows }),
  ]);

  return { count: rows.length };
}
