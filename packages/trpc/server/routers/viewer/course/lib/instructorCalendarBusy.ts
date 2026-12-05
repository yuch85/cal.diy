import dayjs from "@calcom/dayjs";
import { getBusyCalendarTimes } from "@calcom/features/calendars/lib/CalendarManager";
import logger from "@calcom/lib/logger";
import { prisma } from "@calcom/prisma";

import type { BusyInterval } from "./assignSlots";
import { nowInCohort } from "./cohortTime";

const log = logger.getSubLogger({ prefix: ["course", "instructorCalendarBusy"] });

// Instructor availability from the instructor's CONNECTED calendars
// (PRD req 13 + 44: YC's Google Calendar conflicts are flagged and
// those slots are not offered). Reads go through cal.com's own
// CalendarManager freebusy path (PRD P3: reuse cal.diy for the
// instructor calendar and busy times) - nothing here calls Google
// directly. Graceful no-op: no connected calendar (no credentials or no
// selected calendars) or any calendar fetch failure means no calendar
// busy times, so a course without the Google link schedules exactly as
// before and a calendar outage never blocks scheduling.

export type InstructorCalendarBusyDb = Pick<typeof prisma, "courseCohort" | "credential" | "selectedCalendar">;

// Convert UTC busy events to wall-clock BusyIntervals in the cohort
// timezone, one row per date touched (an event crossing midnight lands
// on every date it covers). Exported for direct testing.
export function busyEventsToIntervals(
  events: { start: Date | string; end: Date | string }[],
  timezone: string
): BusyInterval[] {
  const out: BusyInterval[] = [];
  for (const ev of events) {
    const startMs = dayjs(ev.start).valueOf();
    const endMs = dayjs(ev.end).valueOf();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    let cursor = startMs;
    while (cursor < endMs) {
      const segStart = dayjs(cursor).tz(timezone);
      const date = segStart.format("YYYY-MM-DD");
      const nextMidnight = segStart.add(1, "day").startOf("day").valueOf();
      const segEndMs = Math.min(endMs, nextMidnight);
      const startMin = segStart.hour() * 60 + segStart.minute();
      let endMin: number;
      if (segEndMs === nextMidnight) {
        endMin = 24 * 60;
      } else {
        const segEnd = dayjs(segEndMs).tz(timezone);
        // Seconds round UP: a busy event ending at 10:00:30 still
        // overlaps a session starting at 10:00.
        endMin = segEnd.hour() * 60 + segEnd.minute() + (segEnd.second() > 0 ? 1 : 0);
      }
      out.push({ date, startMin, endMin });
      cursor = segEndMs;
    }
  }
  return out;
}

// Busy intervals from the instructor's connected calendars over the
// candidate (wall-clock, cohort timezone) dates. The date list bounds
// the freebusy query; dates outside it are not checked, so callers must
// include every candidate date (pool + explicit override slots).
export async function getInstructorCalendarBusy(
  cohortId: number,
  instructorUserId: number,
  candidateDates: string[],
  db: InstructorCalendarBusyDb = prisma
): Promise<BusyInterval[]> {
  if (candidateDates.length === 0) return [];
  const { timezone } = await nowInCohort(cohortId, db);

  const credentials = await db.credential.findMany({
    where: { userId: instructorUserId, type: { endsWith: "_calendar" } },
    select: {
      id: true,
      type: true,
      key: true,
      encryptedKey: true,
      userId: true,
      teamId: true,
      appId: true,
      invalid: true,
      delegationCredentialId: true,
      user: { select: { email: true } },
    },
  });
  if (credentials.length === 0) return [];
  const selectedCalendars = await db.selectedCalendar.findMany({
    where: { userId: instructorUserId },
  });
  if (selectedCalendars.length === 0) return [];

  const minDate = candidateDates.reduce((a, b) => (a < b ? a : b));
  const maxDate = candidateDates.reduce((a, b) => (a > b ? a : b));
  const dateFrom = dayjs.tz(`${minDate} 00:00`, timezone).toISOString();
  const dateTo = dayjs.tz(`${maxDate} 23:59`, timezone).toISOString();

  let result: Awaited<ReturnType<typeof getBusyCalendarTimes>>;
  try {
    result = await getBusyCalendarTimes(credentials, dateFrom, dateTo, selectedCalendars);
  } catch (error) {
    // Never let a calendar outage block course scheduling.
    log.warn("calendar busy fetch failed; scheduling without calendar busy times", {
      cohortId,
      instructorUserId,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
  if (!result.success) {
    log.warn("calendar busy fetch unsuccessful; scheduling without calendar busy times", {
      cohortId,
      instructorUserId,
    });
    return [];
  }
  return busyEventsToIntervals(result.data, timezone);
}
