import { describe, expect, it } from "vitest";

import { sequenceBetween } from "./createLesson.handler";
import { ZCreateLessonInputSchema } from "./createLesson.schema";

describe("sequenceBetween", () => {
  it("places first, last and between without touching neighbours", () => {
    expect(sequenceBetween(null, null)).toBe(1);
    expect(sequenceBetween(null, 1)).toBe(0);
    expect(sequenceBetween(8, null)).toBe(8.5);
    expect(sequenceBetween(4, 5)).toBe(4.5);
  });

  it("survives many repeated insertions at the same spot, then refuses instead of tying", () => {
    let prev = 4;
    const next = 5;
    const seen = new Set<number>([prev, next]);
    let refused = false;
    for (let i = 0; i < 200; i++) {
      const s = sequenceBetween(prev, next);
      if (s === null) {
        refused = true;
        break;
      }
      expect(s).toBeGreaterThan(prev);
      expect(s).toBeLessThan(next);
      expect(seen.has(s)).toBe(false);
      seen.add(s);
      prev = s; // always insert immediately before `next`
    }
    expect(refused).toBe(true);
    expect(seen.size).toBeGreaterThan(40);
  });
});

describe("ZCreateLessonInputSchema", () => {
  const lesson = { cohortId: 1, phase: "ADVANCED", position: 4, title: "t", length: 90 };
  it("keeps the existing lesson input valid and unchanged (kind defaults to LESSON)", () => {
    const r = ZCreateLessonInputSchema.parse(lesson);
    expect(r.kind).toBe("LESSON");
  });
  it("requires a position for a lesson and rejects event-only fields on it", () => {
    expect(ZCreateLessonInputSchema.safeParse({ ...lesson, position: undefined }).success).toBe(false);
    expect(ZCreateLessonInputSchema.safeParse({ ...lesson, placeAfterLessonId: 1 }).success).toBe(false);
  });
  it("requires an event to state placement and audience; never compulsory by accident", () => {
    const ev = { cohortId: 1, phase: "ADVANCED", kind: "EVENT", title: "Clinic", length: 60 };
    expect(ZCreateLessonInputSchema.safeParse(ev).success).toBe(false);
    expect(ZCreateLessonInputSchema.safeParse({ ...ev, placeAfterLessonId: 3 }).success).toBe(false);
    expect(ZCreateLessonInputSchema.safeParse({ ...ev, audience: "ALL_STUDENTS_AND_INSTRUCTOR" }).success).toBe(false);
    expect(
      ZCreateLessonInputSchema.safeParse({ ...ev, placeAfterLessonId: null, audience: "ALL_STUDENTS_AND_INSTRUCTOR" }).success
    ).toBe(true);
    expect(
      ZCreateLessonInputSchema.safeParse({ ...ev, placeAfterLessonId: 3, audience: "ALL_STUDENTS_AND_INSTRUCTOR", position: 5 }).success
    ).toBe(false);
  });
});
