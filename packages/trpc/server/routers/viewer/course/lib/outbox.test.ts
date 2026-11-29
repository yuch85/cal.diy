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
