// Singapore gazetted public holidays and the working-day rule for course
// scheduling (YC, 29 Nov 2026: "Sessions timings are always 10am-11.30am
// and 3-4.30pm on working days").
//
// Rule: a working day is Mon-Fri that is not a gazetted public holiday;
// when a holiday falls on a Sunday the following Monday is the holiday
// (MOM, https://www.mom.gov.sg/newsroom/press-releases/2025/0616-public-holidays-for-2026).
//
// Wired (29 Nov 2026, per YC's deploy approval excluding SG public
// holidays): offered-dates validation, availability-mark validation,
// custom-time proposals, the provisional marking window and the
// solver's pool floor all reject Mon-Fri that are gazetted public
// holidays.
//
// Hari Raya Puasa / Hari Raya Haji dates are MOM-marked "subject to
// confirmation"; they are far outside any near-term cohort window. 2027
// holds only New Year's Day (fixed by rule) until MOM publishes the full
// 2027 list.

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
  // 2027 (fixed-date only, pending MOM's full list)
  "2027-01-01", // New Year's Day (Fri)
];

const HOLIDAY_SET = new Set(SG_PUBLIC_HOLIDAYS);

// YYYY-MM-DD wall-clock in the cohort timezone, matching the rest of the
// course models' date handling.
export function isSingaporePublicHoliday(date: string): boolean {
  return HOLIDAY_SET.has(date);
}

export function isWorkingDay(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (day === 0 || day === 6) return false;
  return !HOLIDAY_SET.has(date);
}
