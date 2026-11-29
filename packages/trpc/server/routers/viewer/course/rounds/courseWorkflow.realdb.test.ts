// @vitest-environment node
// Real database, real handlers, the whole instructor workflow in the order a
// user performs it: create cohort -> add participants -> open phase -> create
// lessons -> offer dates -> issue links -> instructor and participants mark
// availability -> propose -> confirm -> participant dashboard. Nothing is
// pre-seeded except the instructor's user row (the session stand-in).
// Skipped unless COURSE_REAL_DB=1 and DATABASE_URL points at a migrated
// scratch database. Cleanup is scoped to this run's tag; nothing global is
// deleted. Fixture data only: no real names, dates chosen from "tomorrow".
import { afterAll, describe, expect, it } from "vitest";

import prisma from "@calcom/prisma";

import { addParticipantsHandler } from "../cohorts/addParticipants.handler";
import { createCohortHandler } from "../cohorts/createCohort.handler";
import { myDashboardHandler } from "../cohorts/myDashboard.handler";
import { openPhaseHandler } from "../cohorts/openPhase.handler";
import { setOfferedDatesHandler } from "../cohorts/setOfferedDates.handler";
import { setMineHandler } from "../availability/setMine.handler";
import { createLessonHandler } from "../lessons/createLesson.handler";
import { isWorkingDay } from "../lib/sgHolidays";
import { issueLinksHandler } from "../links/issueLinks.handler";
import { participantCalendarIcsHandler } from "../../../publicViewer/course/calendarIcs.handler";
import { participantDashboardHandler } from "../../../publicViewer/course/dashboard.handler";
import { participantSetAvailabilityHandler } from "../../../publicViewer/course/setAvailability.handler";
import { confirmScheduleHandler, proposeScheduleHandler } from "./schedule.handler";

const run = process.env.COURSE_REAL_DB === "1";
const tag = `wf${Date.now()}`;
let cohortId = 0;
let userId = 0;

function workingDays(n: number): string[] {
  const out: string[] = [];
  for (let i = 1; out.length < n; i++) {
    const s = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
    if (isWorkingDay(s)) out.push(s);
  }
  return out;
}

// A Saturday inside the holiday list's range (not a date past the list, which
// is refused for a different reason).
function nextWeekend(): string {
  for (let i = 1; ; i++) {
    const d = new Date(Date.now() + i * 86400000);
    if (d.getUTCDay() === 6) return d.toISOString().slice(0, 10);
  }
}

describe.skipIf(!run)("course workflow: real DB, real handlers, end to end", () => {
  afterAll(async () => {
    if (cohortId) await prisma.courseCohort.deleteMany({ where: { id: cohortId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("instructor creates a cohort and schedules a phase with participants marking through their links", async () => {
    const u = await prisma.user.create({ data: { email: `${tag}@example.test`, username: tag } });
    userId = u.id;
    const ctx = { user: { id: u.id, name: "Fixture Instructor", email: u.email } } as never;

    // 1. New cohort (the path the New cohort form calls): defaults Singapore, caller is its INSTRUCTOR.
    const cohort = await createCohortHandler({ ctx, input: { name: `${tag} cohort` } } as never);
    cohortId = cohort.id;
    expect(cohort.timezone).toBe("Asia/Singapore");
    const inst = await prisma.courseMembership.findFirstOrThrow({ where: { cohortId, userId: u.id } });
    expect(inst.role).toBe("INSTRUCTOR");

    // 2. Participants, then phase open and two lessons.
    await addParticipantsHandler({
      ctx,
      input: {
        cohortId,
        participants: [
          { displayName: "Student A", email: `a-${tag}@example.test`, role: "STUDENT" },
          { displayName: "Student B", email: `b-${tag}@example.test`, role: "STUDENT" },
        ],
      },
    } as never);
    await openPhaseHandler({ ctx, input: { cohortId, phase: "BASIC" } } as never);
    for (const position of [1, 2])
      await createLessonHandler({ ctx, input: { cohortId, phase: "BASIC", position, title: `L${position}`, length: 90 } } as never);

    // 3. Offered dates: working days only; a weekend date is refused and writes nothing.
    const days = workingDays(4);
    const weekend = nextWeekend();
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId, phase: "BASIC", dates: [weekend] } } as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("working day") });
    expect(await prisma.phaseOfferedDate.count({ where: { cohortId } })).toBe(0);
    await setOfferedDatesHandler({ ctx, input: { cohortId, phase: "BASIC", dates: days } } as never);

    // 4. Links for everyone without an account; marks: instructor via session, students via their own token.
    const { issued } = await issueLinksHandler({ ctx, input: { cohortId } } as never);
    const students = issued.filter((i: { role: string }) => i.role === "STUDENT");
    expect(students).toHaveLength(2);
    await setMineHandler({ ctx, input: { cohortId, phase: "BASIC", marks: days.map((date) => ({ date, slot: "AM" })) } } as never);
    for (const s of students)
      await participantSetAvailabilityHandler({
        input: { token: s.token, phase: "BASIC", marks: days.map((date) => ({ date, slot: "AM" as const })) },
      } as never);

    // 5. Propose then confirm: the two lessons land on the earliest two common days, in teaching order.
    const p = await proposeScheduleHandler({ ctx, input: { cohortId, phase: "BASIC" } } as never);
    expect(p.proposal).toHaveLength(2);
    const dates = p.proposal.map((a: { date: string }) => a.date);
    expect(dates).toEqual(days.slice(0, 2));
    const done = await confirmScheduleHandler({ ctx, input: { cohortId, phase: "BASIC", proposalHash: p.proposalHash } } as never);
    expect(done.state).toBe("CONFIRMED");

    // 6. What the people see: instructor session dashboard and each student's link dashboard.
    const mine = await myDashboardHandler({ ctx, input: { cohortId } } as never);
    expect(mine.scheduled.map((l: { date: string | null }) => l.date)).toEqual(dates);
    for (const s of students) {
      const d = await participantDashboardHandler({ input: { token: s.token } } as never);
      expect(d.scheduled.map((l: { date: string | null }) => l.date)).toEqual(dates);
      expect(d.profile.role).toBe("STUDENT");
    }
    // A bad token reads nothing.
    await expect(participantDashboardHandler({ input: { token: "not-a-token" } } as never)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    // 7. The calendar file: one VEVENT per scheduled lesson, no token, no emails.
    const ics = await participantCalendarIcsHandler({ input: { token: students[0].token } } as never);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    for (const date of dates) expect(ics).toContain(`DTSTART:${date.replace(/-/g, "")}T02`);
    expect(ics).not.toContain(students[0].token);
    expect(ics).not.toContain("example.test");
    await expect(participantCalendarIcsHandler({ input: { token: "not-a-token" } } as never)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });
});
