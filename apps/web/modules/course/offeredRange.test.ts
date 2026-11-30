import { describe, expect, it } from "vitest";

import { describeRange, expandWorkingDays } from "./offeredRange";

describe("expandWorkingDays", () => {
  it("two months from 2026-12-01 skips weekends and holidays (Christmas Day 2026 is a Friday)", () => {
    const r = expandWorkingDays("2026-12-01", "2027-01-31", "2026-11-30", []);
    expect(r.dates[0]).toBe("2026-12-01");
    expect(r.dates).not.toContain("2026-12-05");
    expect(r.dates).not.toContain("2026-12-25");
    expect(r.dates).not.toContain("2027-01-01");
    expect(r.holidays).toBeGreaterThanOrEqual(2);
    expect(r.weekends).toBeGreaterThan(15);
    expect(r.dates.length + r.weekends + r.holidays).toBe(62);
    expect(r.dates.length).toBeLessThanOrEqual(200);
  });
  it("merges with existing dates without duplicates and sorts", () => {
    const r = expandWorkingDays("2026-12-02", "2026-12-03", "2026-11-30", ["2026-12-03", "2026-12-01"]);
    expect(r.dates).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  });
  it("skips past days and days outside the holiday list, and counts them", () => {
    const r = expandWorkingDays("2026-11-27", "2026-11-30", "2026-11-30", []);
    expect(r.past).toBe(3);
    const u = expandWorkingDays("2027-12-30", "2028-01-04", "2026-11-30", []);
    expect(u.uncovered).toBeGreaterThan(0);
    expect(u.dates.every((d) => d < "2028")).toBe(true);
  });
  it("rejects a reversed or missing range and keeps the existing list", () => {
    expect(expandWorkingDays("2026-12-05", "2026-12-01", "2026-11-30", ["2026-12-01"]).error).toMatch(/before/);
    expect(expandWorkingDays("", "2026-12-01", "2026-11-30", ["2026-12-01"]).dates).toEqual(["2026-12-01"]);
  });
  it("over the 200 limit: refuses and keeps every existing date", () => {
    const existing = ["2028-03-01", "2026-12-01"];
    const r = expandWorkingDays("2026-12-01", "2027-12-31", "2026-11-30", existing);
    expect(r.error).toMatch(/over the 200 limit/);
    expect(r.dates).toEqual(existing);
    expect(r.overCap).toBeGreaterThan(0);
  });
  it("rejects a range beyond 800 days instead of truncating, and keeps the list", () => {
    const r = expandWorkingDays("2026-12-01", "2030-12-31", "2026-11-30", ["2026-12-01"]);
    expect(r.error).toMatch(/longer than 800 days/);
    expect(r.dates).toEqual(["2026-12-01"]);
  });
});
