import { describe, expect, it } from "vitest";

import { searchAssignment } from "./assignSlots";

const lessons = (ids: number[], required: Record<number, number[]> = {}) =>
  ids.map((id, i) => ({ id, position: i + 1, requiredObserverIds: required[id] ?? [] }));

const pool = (...entries: [string, "AM" | "PM"][]) => entries.map(([date, slot]) => ({ date, slot }));

const marks = (m: Record<number, string[]>) => new Map(Object.entries(m).map(([k, v]) => [Number(k), new Set(v)]));

describe("searchAssignment", () => {
  it("assigns chronologically on separate days by default", () => {
    const r = searchAssignment(
      lessons([1, 2]),
      pool(["2027-01-05", "AM"], ["2027-01-05", "PM"], ["2027-01-06", "AM"]),
      marks({})
    );
    expect(r).toEqual([
      { lessonId: 1, date: "2027-01-05", slot: "AM" },
      { lessonId: 2, date: "2027-01-06", slot: "AM" },
    ]);
  });

  it("never places two sessions on one day by default, even when slots exist", () => {
    const r = searchAssignment(lessons([1, 2]), pool(["2027-01-05", "AM"], ["2027-01-05", "PM"]), marks({}));
    expect(r).toBeNull();
  });

  it("allows same-day placement under the explicit override, AM before PM", () => {
    const r = searchAssignment(
      lessons([1, 2]),
      pool(["2027-01-05", "PM"], ["2027-01-05", "AM"]),
      marks({}),
      { allowSameDay: true }
    );
    expect(r).toEqual([
      { lessonId: 1, date: "2027-01-05", slot: "AM" },
      { lessonId: 2, date: "2027-01-05", slot: "PM" },
    ]);
  });

  it("backtracks instead of a greedy first-X false conflict", () => {
    // Lesson 2 has a required observer available only on Jan 6 AM.
    // Greedy first-two would take Jan 5 AM + Jan 6 AM; fine here - but
    // lesson 1 must NOT take Jan 6 AM. Pool order tries Jan 5 PM first.
    const r = searchAssignment(
      lessons([1, 2], { 2: [99] }),
      pool(["2027-01-05", "PM"], ["2027-01-06", "AM"]),
      marks({ 99: ["2027-01-06#AM"] })
    );
    expect(r).toEqual([
      { lessonId: 1, date: "2027-01-05", slot: "PM" },
      { lessonId: 2, date: "2027-01-06", slot: "AM" },
    ]);
  });

  it("returns null on a real conflict (required observer unavailable on all later slots)", () => {
    const r = searchAssignment(
      lessons([1, 2], { 2: [99] }),
      pool(["2027-01-05", "AM"], ["2027-01-06", "AM"]),
      marks({ 99: ["2027-01-05#AM"] })
    );
    // Observer free only Jan 5; lesson 2 must come after lesson 1, so
    // lesson 2 would need Jan 5 while lesson 1 also needs a day <= it.
    expect(r).toBeNull();
  });

  it("keeps teaching order even when an earlier lesson could take a later date", () => {
    const r = searchAssignment(
      lessons([1, 2]),
      pool(["2027-01-06", "AM"], ["2027-01-05", "AM"]),
      marks({})
    );
    expect(r).toEqual([
      { lessonId: 1, date: "2027-01-05", slot: "AM" },
      { lessonId: 2, date: "2027-01-06", slot: "AM" },
    ]);
  });
});
