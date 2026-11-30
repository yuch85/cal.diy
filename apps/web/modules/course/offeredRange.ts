import {
  HOLIDAY_COVERAGE_END,
  isHolidayListCovered,
  isSingaporePublicHoliday,
  isWorkingDay,
} from "@calcom/trpc/server/routers/viewer/course/lib/sgHolidays";

// Same ceiling as the setOfferedDates schema.
export const MAX_OFFERED_DATES = 200;

export type RangeResult = {
  dates: string[];
  weekends: number;
  holidays: number;
  past: number;
  uncovered: number;
  overCap: number;
  error?: string;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function nextDay(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

// Working days from start to end inclusive, merged with the dates already
// listed. Weekends, Singapore public holidays, days before today and days
// outside the holiday list are skipped and counted, never silently added.
// The save call re-validates everything; this only fills the list.
export function expandWorkingDays(start: string, end: string, today: string, existing: string[]): RangeResult {
  const empty: RangeResult = { dates: [], weekends: 0, holidays: 0, past: 0, uncovered: 0, overCap: 0 };
  if (!ISO.test(start) || !ISO.test(end)) return { ...empty, dates: [...existing], error: "Pick a start and an end date." };
  if (end < start) return { ...empty, dates: [...existing], error: "The end date is before the start date." };
  const out = new Set(existing);
  const r = { ...empty };
  let guard = 0;
  let d = start;
  for (; d <= end && guard < 800; d = nextDay(d), guard++) {
    if (d < today) r.past++;
    else if (!isHolidayListCovered(d)) r.uncovered++;
    else if (isWorkingDay(d)) out.add(d);
    else if (isSingaporePublicHoliday(d)) r.holidays++;
    else r.weekends++;
  }
  if (d <= end) {
    return { ...empty, dates: [...existing], error: "That range is longer than 800 days. Nothing was changed; use a shorter range." };
  }
  const dates = Array.from(out).sort();
  if (dates.length > MAX_OFFERED_DATES) {
    // Never drop dates silently: refuse and leave the list as it was.
    return {
      ...empty,
      dates: [...existing],
      overCap: dates.length - MAX_OFFERED_DATES,
      error: `That would make ${dates.length} dates, over the ${MAX_OFFERED_DATES} limit. Nothing was changed; use a shorter range.`,
    };
  }
  r.dates = dates;
  return r;
}

export function describeRange(r: RangeResult): string {
  if (r.error) return r.error;
  const skipped: string[] = [];
  if (r.weekends) skipped.push(`${r.weekends} weekend day${r.weekends === 1 ? "" : "s"}`);
  if (r.holidays) skipped.push(`${r.holidays} public holiday${r.holidays === 1 ? "" : "s"}`);
  if (r.past) skipped.push(`${r.past} past day${r.past === 1 ? "" : "s"}`);
  if (r.uncovered) skipped.push(`${r.uncovered} day${r.uncovered === 1 ? "" : "s"} outside the holiday list (ends ${HOLIDAY_COVERAGE_END})`);
  let s = `${r.dates.length} working days in the list.`;
  if (skipped.length) s += ` Skipped ${skipped.join(", ")}.`;
  if (r.overCap) s += ` ${r.overCap} dates over the ${MAX_OFFERED_DATES} limit were left out.`;
  return `${s} Not saved yet: press Save offered dates.`;
}
