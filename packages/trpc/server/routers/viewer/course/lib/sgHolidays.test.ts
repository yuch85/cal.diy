import { describe, expect, it } from "vitest";

import { isSingaporePublicHoliday, isWorkingDay, SG_PUBLIC_HOLIDAYS } from "./sgHolidays";

describe("sgHolidays (inert prep)", () => {
  it("weekdays are working days", () => {
    expect(isWorkingDay("2026-12-07")).toBe(true); // Mon
    expect(isWorkingDay("2026-12-11")).toBe(true); // Fri
  });

  it("weekends are not working days", () => {
    expect(isWorkingDay("2026-12-05")).toBe(false); // Sat
    expect(isWorkingDay("2026-12-06")).toBe(false); // Sun
  });

  it("gazetted holidays are not working days", () => {
    expect(isWorkingDay("2026-12-25")).toBe(false); // Christmas (Fri)
    expect(isWorkingDay("2027-01-01")).toBe(false); // New Year (Fri)
    expect(isWorkingDay("2026-04-03")).toBe(false); // Good Friday
  });

  it("Sunday holidays are observed on Monday", () => {
    expect(isSingaporePublicHoliday("2026-06-01")).toBe(true); // Vesak observed
    expect(isSingaporePublicHoliday("2026-08-10")).toBe(true); // National Day observed
    expect(isWorkingDay("2026-06-01")).toBe(false);
  });

  it("list is well-formed", () => {
    for (const d of SG_PUBLIC_HOLIDAYS) expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
