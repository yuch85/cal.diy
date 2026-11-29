// Singapore gazetted public holidays and the working-day rule for course
// scheduling (YC, 29 Nov 2026: "Sessions timings are always 10am-11.30am
// and 3-4.30pm on working days").
//
// Rule: a working day is Mon-Fri that is not a gazetted public holiday;
// when a holiday falls on a Sunday the following Monday is the holiday
// (MOM, sources below).
//
// Wired (29 Nov 2026, per YC's deploy approval excluding SG public
// holidays): offered-dates validation, availability-mark validation,
// custom-time proposals, the provisional marking window and the
// solver's pool floor all reject Mon-Fri that are gazetted public
// holidays.
//
// Hari Raya Puasa / Hari Raya Haji dates are MOM-marked "subject to
// confirmation" in both years' lists.
//
// 2026: https://www.mom.gov.sg/newsroom/press-releases/2025/0616-public-holidays-for-2026
// 2027: https://www.mom.gov.sg/newsroom/press-releases/2026/0618-public-holidays-for-2027
// (11 gazetted holidays; the 2027 list was published 18 Jun 2026).

export const SG_PUBLIC_HOLIDAYS: readonly string[] = [
  // 2026 (MOM gazetted, observed dates applied)
  "2026-01-01", // New Year's Day (Thu)
  "2026-02-17", // Chinese New Year (Tue)
  "2026-02-18", // Chinese New Year (Wed)
  "2026-03-21", // Hari Raya Puasa (Sat, subject to confirmation)
  "2026-04-03", // Good Friday
  "2026-05-01", // Labour Day (Fri)
  "2026-05-27", // Hari Raya Haji (Wed, subject to confirmation)
  "2026-06-01", // Vesak Day observed (Mon; 31 May falls Sunday)
  "2026-08-10", // National Day observed (Mon; 9 Aug falls Sunday)
  "2026-11-09", // Deepavali observed (Mon; 8 Nov falls Sunday)
  "2026-12-25", // Christmas Day (Fri)
  // 2027 (MOM gazetted 18 Jun 2026; footnote: Monday 8 Feb 2027 is a
  // public holiday because CNY day 2 falls on Sunday 7 Feb)
  "2027-01-01", // New Year's Day (Fri)
  "2027-02-06", // Chinese New Year (Sat)
  "2027-02-07", // Chinese New Year (Sun)
  "2027-02-08", // Chinese New Year observed (Mon, per MOM footnote)
  "2027-03-10", // Hari Raya Puasa (Wed, subject to confirmation)
  "2027-03-26", // Good Friday
  "2027-05-01", // Labour Day (Sat)
  "2027-05-17", // Hari Raya Haji (Mon, subject to confirmation)
  "2027-05-20", // Vesak Day (Thu)
  "2027-08-09", // National Day (Mon)
  "2027-10-28", // Deepavali (Thu)
  "2027-12-25", // Christmas Day (Sat)
];

const HOLIDAY_SET = new Set(SG_PUBLIC_HOLIDAYS);

// Years the list above is complete for (ADR-12). A date outside them is
// UNKNOWN, not a working day: it must never pass quietly. Extend only
// from the MOM gazette for the new year, then bump LAST_COVERED_YEAR.
export const FIRST_COVERED_YEAR = 2026;
export const LAST_COVERED_YEAR = 2027;
export const HOLIDAY_COVERAGE_END = `${LAST_COVERED_YEAR}-12-31`;

export function isHolidayListCovered(date: string): boolean {
  const year = Number(date.slice(0, 4));
  return year >= FIRST_COVERED_YEAR && year <= LAST_COVERED_YEAR;
}

// YYYY-MM-DD wall-clock in the cohort timezone, matching the rest of the
// course models' date handling.
export function isSingaporePublicHoliday(date: string): boolean {
  return HOLIDAY_SET.has(date);
}

// Fails closed: a date the holiday list does not cover is not treated as
// a working day, so pools and windows exclude it instead of guessing.
export function isWorkingDay(date: string): boolean {
  if (!isHolidayListCovered(date)) return false;
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (day === 0 || day === 6) return false;
  return !HOLIDAY_SET.has(date);
}

// The reason a date cannot be used, or null when it can. Validators show
// this text; an uncovered year gets its own explicit message instead of
// the misleading "not a working day".
export function workingDayProblem(date: string): string | null {
  if (Number(date.slice(0, 4)) < FIRST_COVERED_YEAR) {
    return `${date} is before the Singapore public-holiday list begins (${FIRST_COVERED_YEAR})`;
  }
  if (!isHolidayListCovered(date)) {
    return `${date} is outside the Singapore public-holiday list (covered ${FIRST_COVERED_YEAR}-${LAST_COVERED_YEAR}); the list has not been updated past ${LAST_COVERED_YEAR}`;
  }
  if (!isWorkingDay(date)) {
    return `${date} is not a working day (Mon-Fri except Singapore public holidays)`;
  }
  return null;
}
