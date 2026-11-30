import { describe, expect, it } from "vitest";

import { planReorder, ReorderError } from "./reorderLessons.handler";
import { ZReorderLessonsInputSchema } from "./reorderLessons.schema";

type Status = "SCHEDULED" | "HELD" | "CANCELLED" | null;
// Fixtures keep position = sequence unless a row says otherwise.
const items = (rows: [number, number, Status][]) =>
  rows.map(([id, sequence, status]) => ({ id, sequence, position: sequence, status }));

describe("planReorder", () => {
  it("reorders unscheduled items and rewrites their sequences and positions", () => {
    const cur = items([
      [1, 1, null],
      [2, 2, null],
      [3, 3, null],
    ]);
    const plan = planReorder(cur, [3, 1, 2]);
    expect(plan.updates).toEqual([
      { id: 3, sequence: 1, position: 1 },
      { id: 1, sequence: 2, position: 2 },
      { id: 2, sequence: 3, position: 3 },
    ]);
  });

  it("keeps a scheduled anchor in place and spreads movers around it", () => {
    const cur = items([
      [1, 1, null],
      [2, 2, "SCHEDULED"],
      [3, 3, null],
      [4, 4, null],
    ]);
    const plan = planReorder(cur, [3, 2, 4, 1]);
    const seq = new Map(plan.updates.map((u) => [u.id, u.sequence]));
    const pos = new Map(plan.updates.map((u) => [u.id, u.position]));
    // the anchor is untouched: same index, sequence, position and label
    expect(plan.updates.find((u) => u.id === 2)).toBeUndefined();
    // mover before the anchor lands below its sequence; movers after, above
    expect(seq.get(3) as number).toBeLessThan(2);
    expect(seq.get(4) as number).toBeGreaterThan(2);
    expect(seq.get(1) as number).toBeGreaterThan(seq.get(4) as number);
    // positions follow the new order so labels never go stale
    expect(pos.get(3)).toBe(1);
    expect(pos.get(4)).toBe(3);
    expect(pos.get(1)).toBe(4);
  });

  it("refuses to move a scheduled or held session off its slot", () => {
    const cur = items([
      [1, 1, null],
      [2, 2, "SCHEDULED"],
      [3, 3, "HELD"],
      [4, 4, null],
    ]);
    expect(() => planReorder(cur, [2, 1, 3, 4])).toThrowError(ReorderError);
    expect(() => planReorder(cur, [1, 2, 4, 3])).toThrowError(ReorderError);
    expect(() => planReorder(cur, [4, 2, 3, 1])).toThrowError(ReorderError);
  });

  it("lets a cancelled item move like an unscheduled one", () => {
    const cur = items([
      [1, 1, "CANCELLED"],
      [2, 2, null],
    ]);
    const plan = planReorder(cur, [2, 1]);
    expect(plan.updates).toEqual([
      { id: 2, sequence: 1, position: 1 },
      { id: 1, sequence: 2, position: 2 },
    ]);
  });

  it("requires the exact current set, no gaps or duplicates", () => {
    const cur = items([
      [1, 1, null],
      [2, 2, null],
    ]);
    expect(() => planReorder(cur, [1])).toThrowError(ReorderError);
    expect(() => planReorder(cur, [1, 1])).toThrowError(ReorderError);
    expect(() => planReorder(cur, [1, 9])).toThrowError(ReorderError);
  });

  it("keeps teaching order strictly increasing across many inserts between anchors", () => {
    const cur = items([
      [1, 1, "HELD"],
      [2, 2, null],
      [3, 3, null],
      [4, 4, "SCHEDULED"],
    ]);
    const plan = planReorder(cur, [1, 3, 2, 4]);
    const all = new Map(cur.map((i) => [i.id, i.sequence]));
    for (const u of plan.updates) all.set(u.id, u.sequence);
    const ordered = [1, 3, 2, 4].map((id) => all.get(id) as number);
    for (let i = 1; i < ordered.length; i++) expect(ordered[i]).toBeGreaterThan(ordered[i - 1]);
  });

  it("keeps floats before the first anchor strictly positive, leaving room to insert", () => {
    const cur: ReturnType<typeof items> = [
      { id: 1, sequence: 0.5, position: 1, status: null },
      { id: 2, sequence: 1, position: 2, status: "SCHEDULED" },
      { id: 3, sequence: 2, position: 3, status: null },
      { id: 4, sequence: 3, position: 4, status: null },
    ];
    const plan = planReorder(cur, [3, 2, 1, 4]);
    // planReorder omits rows whose sequence and position are unchanged
    // (id 4 keeps slot 4 here), so assert on the effective sequences
    const all = new Map(cur.map((i) => [i.id, i.sequence]));
    for (const u of plan.updates) all.set(u.id, u.sequence);
    const first = all.get(3) as number;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    // and the run after the anchor stays increasing
    expect(all.get(1) as number).toBeGreaterThan(1);
    expect(all.get(4) as number).toBeGreaterThan(all.get(1) as number);
  });
});

describe("ZReorderLessonsInputSchema", () => {
  it("takes cohort, phase and a non-empty id list", () => {
    expect(ZReorderLessonsInputSchema.safeParse({ cohortId: 1, phase: "BASIC", lessonIds: [2, 1] }).success).toBe(true);
    expect(ZReorderLessonsInputSchema.safeParse({ cohortId: 1, phase: "BASIC", lessonIds: [] }).success).toBe(false);
    expect(ZReorderLessonsInputSchema.safeParse({ cohortId: 1, phase: "NOPE", lessonIds: [1] }).success).toBe(false);
  });
});
