import { describe, expect, it } from "vitest";

import { monthWeeks, monthsOf } from "./monthGrid";

describe("monthGrid", () => {
  it("lists distinct months in order", () => {
    expect(monthsOf(["2027-01-04", "2026-12-30", "2027-01-05"])).toEqual(["2026-12", "2027-01"]);
  });
  it("lays out Dec 2026 Monday-first with offered days flagged", () => {
    const w = monthWeeks("2026-12", new Set(["2026-12-01", "2026-12-31"]));
    expect(w.every((r) => r.length === 7)).toBe(true);
    // 1 Dec 2026 is a Tuesday: one leading blank.
    expect(w[0][0]).toBeNull();
    expect(w[0][1]).toEqual({ date: "2026-12-01", day: 1, offered: true });
    const flat = w.flat().filter(Boolean);
    expect(flat).toHaveLength(31);
    expect(flat.filter((c) => c?.offered)).toHaveLength(2);
  });
});
