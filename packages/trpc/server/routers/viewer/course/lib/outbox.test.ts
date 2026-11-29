import { describe, expect, it, vi } from "vitest";

import { planConfirmSummaryNotices, planRoundOpenNotices, writeOutbox } from "./outbox";

const base = { cohortId: 1, roundId: 5, revision: 2, phase: "BASIC" as const };
const people = [
  { membershipId: 1, email: "a@x.test" },
  { membershipId: 2, email: null },
  { membershipId: 3, email: "c@x.test" },
  { membershipId: 3, email: "c@x.test" },
];

describe("outbox planners", () => {
  it("plans one ROUND_OPEN row per reachable recipient, deduped", () => {
    const rows = planRoundOpenNotices(base, people);
    expect(rows.map((r) => r.membershipId)).toEqual([1, 3]);
    expect(rows.every((r) => r.kind === "ROUND_OPEN" && r.revision === 2)).toBe(true);
  });

  it("plans one consolidated post-confirm summary per recipient: upcoming rows, held count, cancelled names, no tokens", () => {
    const rows = planConfirmSummaryNotices(base, people, {
      upcoming: [
        { lessonId: 2, position: 2, title: "B", date: "2026-12-03", startMin: 540, endMin: 720 },
        { lessonId: 1, position: 1, title: "A", date: "2026-12-01", startMin: 540, endMin: 720 },
      ],
      heldCount: 3,
      cancelled: [{ position: 0, title: "Dropped" }],
    });
    expect(rows).toHaveLength(2);
    const p = rows[0].payload as { upcoming: { lessonId: number }[]; heldCount: number; cancelled: unknown[] };
    expect(p.upcoming.map((s) => s.lessonId)).toEqual([1, 2]);
    expect(p.heldCount).toBe(3);
    expect(p.cancelled).toEqual([{ position: 0, title: "Dropped" }]);
    expect(JSON.stringify(rows)).not.toMatch(/tokenHash|raw/i);
  });

  it("ROUND_OPEN payload names the phase and re-poll and carries only a link placeholder", () => {
    const [row] = planRoundOpenNotices(base, people);
    expect(row.payload).toMatchObject({ phase: "BASIC", repoll: true, portalLink: "PLACEHOLDER_RESOLVED_AT_SEND" });
  });

  it("writes with skipDuplicates and skips the call for no rows", async () => {
    const createMany = vi.fn().mockResolvedValue({ count: 2 });
    const db = { courseOutboxNotice: { createMany } };
    await writeOutbox(db, planRoundOpenNotices(base, people));
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    createMany.mockClear();
    expect(await writeOutbox(db, [])).toEqual({ count: 0 });
    expect(createMany).not.toHaveBeenCalled();
  });
});


import { buildCourseFinalSummary, type CourseLessonState } from "./outbox";

describe("buildCourseFinalSummary", () => {
  const a = (status: "SCHEDULED" | "HELD" | "CANCELLED", date = "2027-01-05") => ({ date, startMin: 600, endMin: 690, status });
  const L = (id: number, phase: "BASIC" | "ADVANCED", position: number, assignment: CourseLessonState["assignment"]): CourseLessonState => ({
    id,
    phase,
    position,
    title: `L${id}`,
    assignment,
  });

  it("is null for an empty course or when any lesson has no assignment", () => {
    expect(buildCourseFinalSummary([])).toBeNull();
    expect(buildCourseFinalSummary([L(1, "BASIC", 1, a("SCHEDULED")), L(2, "ADVANCED", 1, null)])).toBeNull();
  });

  it("is null while a phase has no lessons yet (course not fully provisioned), however fixed the other phase is", () => {
    expect(buildCourseFinalSummary([L(1, "BASIC", 1, a("SCHEDULED"))])).toBeNull();
    expect(buildCourseFinalSummary([L(2, "ADVANCED", 1, a("HELD"))])).toBeNull();
  });

  it("splits by phase: upcoming sorted, held counted, cancelled named, same input twice gives the same output", () => {
    const lessons = [
      L(3, "BASIC", 2, a("SCHEDULED", "2027-01-07")),
      L(1, "BASIC", 1, a("HELD", "2026-11-20")),
      L(5, "ADVANCED", 2, a("CANCELLED")),
      L(4, "ADVANCED", 1, a("SCHEDULED", "2027-02-02")),
    ];
    const out = buildCourseFinalSummary(lessons)!;
    expect(out.BASIC.heldCount).toBe(1);
    expect(out.BASIC.upcoming.map((u) => u.lessonId)).toEqual([3]);
    expect(out.ADVANCED.cancelled).toEqual([{ position: 2, title: "L5" }]);
    expect(out.ADVANCED.upcoming.map((u) => u.lessonId)).toEqual([4]);
    expect(buildCourseFinalSummary([...lessons].reverse())).toEqual(out);
  });
});
