// @vitest-environment node
// Real DB: readCourseFinalSummary against real Prisma. Skipped unless
// COURSE_REAL_DB=1 and DATABASE_URL points at a migrated scratch DB.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import prisma from "@calcom/prisma";

import { readCourseFinalSummary } from "./outbox";

const run = process.env.COURSE_REAL_DB === "1";
const tag = `final${Date.now()}`;
const ids: Record<string, number> = {};
const t = (h: number, m = 0) => new Date(Date.UTC(1970, 0, 1, h, m));
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe.skipIf(!run)("readCourseFinalSummary (real DB)", () => {
  beforeAll(async () => {
    const u = await prisma.user.create({ data: { email: `${tag}@example.test`, username: tag } });
    const a = await prisma.courseCohort.create({ data: { name: `${tag}A` } });
    const b = await prisma.courseCohort.create({ data: { name: `${tag}B` } });
    ids.a = a.id;
    ids.b = b.id;
    const lesson = (cohortId: number, phase: "BASIC" | "ADVANCED", position: number) =>
      prisma.courseLesson.create({
        data: { cohortId, instructorId: u.id, phase, position, title: `${tag}-${phase}${position}`, length: 90 },
      });
    const assign = (lessonId: number, date: string, status: "SCHEDULED" | "HELD" | "CANCELLED") =>
      prisma.lessonAssignment.create({
        data: { lessonId, date: d(date), startTime: t(10), endTime: t(11, 30), status, assignedById: u.id },
      });
    const a1 = await lesson(a.id, "BASIC", 1);
    const a2 = await lesson(a.id, "BASIC", 2);
    const a3 = await lesson(a.id, "ADVANCED", 1);
    ids.a3 = a3.id;
    await assign(a1.id, "2026-11-20", "HELD");
    await assign(a2.id, "2027-01-05", "SCHEDULED");
    // cohort B is fully fixed on its own and must not leak into A
    const b1 = await lesson(b.id, "BASIC", 1);
    await assign(b1.id, "2027-03-02", "SCHEDULED");
  });

  afterAll(async () => {
    await prisma.courseCohort.deleteMany({ where: { id: { in: [ids.a, ids.b] } } });
    await prisma.user.deleteMany({ where: { email: `${tag}@example.test` } });
    await prisma.$disconnect();
  }, 60_000);

  it("is null while any lesson of the cohort is unscheduled, and a cohort with only one phase's lessons is never final", async () => {
    expect(await readCourseFinalSummary(prisma as never, ids.a)).toBeNull();
    // cohort B has only BASIC lessons: a phase with no lessons yet is not "final"
    expect(await readCourseFinalSummary(prisma as never, ids.b)).toBeNull();
  });

  it("returns the whole-course state once the last lesson is assigned, with times read back correctly", async () => {
    await prisma.lessonAssignment.create({
      data: { lessonId: ids.a3, date: d("2027-02-02"), startTime: t(15), endTime: t(16, 30), status: "SCHEDULED", assignedById: (await prisma.user.findFirstOrThrow({ where: { email: `${tag}@example.test` } })).id },
    });
    const s = await readCourseFinalSummary(prisma as never, ids.a);
    expect(s?.BASIC.heldCount).toBe(1);
    expect(s?.BASIC.upcoming.map((u) => u.date)).toEqual(["2027-01-05"]);
    expect(s?.ADVANCED.upcoming).toEqual([
      expect.objectContaining({ date: "2027-02-02", startMin: 900, endMin: 990 }),
    ]);
  });
});
