import { describe, expect, it } from "vitest";

import { isSingaporePublicHoliday, isWorkingDay, SG_PUBLIC_HOLIDAYS, isHolidayListCovered, workingDayProblem } from "./sgHolidays";

describe("sgHolidays", () => {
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

  it("2027 gazetted list (MOM, 18 Jun 2026) covers the cohort horizon", () => {
    expect(isWorkingDay("2027-02-08")).toBe(false); // CNY day 2 falls Sunday, Monday observed
    expect(isWorkingDay("2027-03-10")).toBe(false); // Hari Raya Puasa (Wed)
    expect(isWorkingDay("2027-03-26")).toBe(false); // Good Friday
    expect(isWorkingDay("2027-05-17")).toBe(false); // Hari Raya Haji (Mon)
    expect(isWorkingDay("2027-05-20")).toBe(false); // Vesak Day (Thu)
    expect(isWorkingDay("2027-08-09")).toBe(false); // National Day (Mon)
    expect(isWorkingDay("2027-10-28")).toBe(false); // Deepavali (Thu)
  });

  it("2027 boundary days around observed holidays stay working days", () => {
    expect(isWorkingDay("2027-02-09")).toBe(true); // Tue after CNY observed Monday
    expect(isWorkingDay("2027-02-05")).toBe(true); // Fri before CNY
    expect(isWorkingDay("2027-03-09")).toBe(true); // Tue before Hari Raya Puasa
  });

  it("list is well-formed", () => {
    for (const d of SG_PUBLIC_HOLIDAYS) expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("fails closed outside the covered years (ADR-12)", () => {
    expect(isHolidayListCovered("2027-12-31")).toBe(true);
    expect(isHolidayListCovered("2028-01-03")).toBe(false);
    expect(isHolidayListCovered("2025-12-31")).toBe(false);
    // 3 Jan 2028 is a Monday: would pass as a working day if unguarded.
    expect(isWorkingDay("2028-01-03")).toBe(false);
    expect(workingDayProblem("2028-01-03")).toMatch(/has not been updated past 2027/);
    expect(workingDayProblem("2025-12-31")).toMatch(/before the Singapore public-holiday list begins/);
    expect(workingDayProblem("2025-12-31")).not.toMatch(/past 2027/);
    expect(workingDayProblem("2027-12-31")).toBeNull(); // Friday, covered, not a holiday
    expect(workingDayProblem("2027-12-25")).toMatch(/not a working day/);
  });
});
