import { describe, expect, it } from "vitest";

import type { PoolEntry } from "./assignSlots";
import { searchAssignment, SLOT_MINUTES } from "./assignSlots";

const lessons = (ids: number[], required: Record<number, number[]> = {}) =>
  ids.map((id, i) => ({ id, position: i + 1, requiredObserverIds: required[id] ?? [] }));

const std = (date: string, slot: "AM" | "PM"): PoolEntry => ({ date, slot, ...SLOT_MINUTES[slot] });
const custom = (date: string, startMin: number, endMin: number, proposalId: number): PoolEntry => ({
  date,
  slot: null,
  startMin,
  endMin,
  proposalId,
});

const feas = (
  m: Record<number, string[]> = {},
  p: Record<number, number[]> = {}
): { observerMarks: Map<number, Set<string>>; observerProposalYes: Map<number, Set<number>> } => ({
  observerMarks: new Map(Object.entries(m).map(([k, v]) => [Number(k), new Set(v)])),
  observerProposalYes: new Map(Object.entries(p).map(([k, v]) => [Number(k), new Set(v)])),
});

describe("searchAssignment", () => {
  it("assigns chronologically on separate days by default", () => {
    const r = searchAssignment(lessons([1, 2]), [std("2027-01-05", "AM"), std("2027-01-05", "PM"), std("2027-01-06", "AM")], feas());
    expect(r?.map((a) => [a.lessonId, a.date, a.slot])).toEqual([
      [1, "2027-01-05", "AM"],
      [2, "2027-01-06", "AM"],
    ]);
  });

  it("never places two sessions on one day by default", () => {
    const r = searchAssignment(lessons([1, 2]), [std("2027-01-05", "AM"), std("2027-01-05", "PM")], feas());
    expect(r).toBeNull();
  });

  it("allows same-day under the explicit override, in chronological order", () => {
    const r = searchAssignment(lessons([1, 2]), [std("2027-01-05", "PM"), std("2027-01-05", "AM")], feas(), {
      allowSameDay: true,
    });
    expect(r?.map((a) => a.slot)).toEqual(["AM", "PM"]);
  });

  it("backtracks instead of a greedy first-X false conflict", () => {
    const r = searchAssignment(
      lessons([1, 2], { 2: [99] }),
      [std("2027-01-05", "PM"), std("2027-01-06", "AM")],
      feas({ 99: ["2027-01-06#AM"] })
    );
    expect(r?.map((a) => [a.date, a.slot])).toEqual([
      ["2027-01-05", "PM"],
      ["2027-01-06", "AM"],
    ]);
  });

  it("returns null on a real conflict", () => {
    const r = searchAssignment(
      lessons([1, 2], { 2: [99] }),
      [std("2027-01-05", "AM"), std("2027-01-06", "AM")],
      feas({ 99: ["2027-01-05#AM"] })
    );
    expect(r).toBeNull();
  });

  it("feeds accepted custom-time proposals as assignable slots with exact times", () => {
    const r = searchAssignment(
      lessons([1, 2]),
      [std("2027-01-05", "AM"), custom("2027-01-06", 17 * 60, 18 * 60 + 30, 42)],
      feas()
    );
    expect(r).toEqual([
      { lessonId: 1, date: "2027-01-05", slot: "AM", startMin: 600, endMin: 690, proposalId: undefined },
      { lessonId: 2, date: "2027-01-06", slot: null, startMin: 1020, endMin: 1110, proposalId: 42 },
    ]);
  });

  it("requires observer confirmation on the exact proposal, not their AM/PM marks", () => {
    const r = searchAssignment(
      lessons([1], { 1: [99] }),
      [custom("2027-01-06", 17 * 60, 18 * 60 + 30, 42)],
      feas({ 99: ["2027-01-06#PM"] }) // marked PM that day but did NOT confirm the 17:00 proposal
    );
    expect(r).toBeNull();
    const ok = searchAssignment(
      lessons([1], { 1: [99] }),
      [custom("2027-01-06", 17 * 60, 18 * 60 + 30, 42)],
      feas({ 99: ["2027-01-06#PM"] }, { 99: [42] })
    );
    expect(ok).not.toBeNull();
  });

  it("continues after the last held session on a re-flow (minOrder)", () => {
    const r = searchAssignment(
      lessons([2]),
      [std("2027-01-05", "AM"), std("2027-01-06", "AM")],
      feas(),
      { minOrder: "2027-01-05 0600" } // lesson 1 held Jan 5 10:00
    );
    expect(r?.map((a) => a.date)).toEqual(["2027-01-06"]);
  });

  it("never overlaps a held session's real interval (busy)", () => {
    const r = searchAssignment(
      lessons([1]),
      [std("2027-01-05", "AM"), std("2027-01-06", "AM")],
      feas(),
      { busy: [{ date: "2027-01-05", startMin: 10 * 60 + 30, endMin: 12 * 60 }] }
    );
    expect(r?.map((a) => a.date)).toEqual(["2027-01-06"]);
  });

  it("reports a real conflict when every candidate overlaps held sessions", () => {
    const r = searchAssignment(lessons([1]), [std("2027-01-05", "AM")], feas(), {
      busy: [{ date: "2027-01-05", startMin: 10 * 60 + 30, endMin: 12 * 60 }],
    });
    expect(r).toBeNull();
  });

  it("rejects same-day choices whose real intervals overlap, even in chronological start order", () => {
    const custom = (date: string, startMin: number, endMin: number) => ({
      date,
      slot: null,
      startMin,
      endMin,
      proposalId: 42,
    });
    const r = searchAssignment(
      lessons([1, 2]),
      [std("2027-01-05", "AM"), custom("2027-01-05", 11 * 60, 12 * 60)],
      feas(),
      { allowSameDay: true }
    );
    // AM is 10:00-11:30; the 11:00-12:00 custom proposal starts later
    // but overlaps it - no valid assignment exists.
    expect(r).toBeNull();
  });

  it("accepts same-day choices whose real intervals merely touch", () => {
    const custom = (date: string, startMin: number, endMin: number) => ({
      date,
      slot: null,
      startMin,
      endMin,
      proposalId: 42,
    });
    const r = searchAssignment(
      lessons([1, 2]),
      [std("2027-01-05", "AM"), custom("2027-01-05", 11 * 60 + 30, 12 * 60 + 30)],
      feas(),
      { allowSameDay: true }
    );
    expect(r?.map((a) => [a.startMin, a.endMin])).toEqual([
      [600, 690],
      [690, 750],
    ]);
  });
});
