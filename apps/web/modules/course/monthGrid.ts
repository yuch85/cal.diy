// Pure month layout for the student availability calendar. Dates are
// YYYY-MM-DD strings in the cohort's calendar; no time zones are involved.
export type MonthCell = { date: string; day: number; offered: boolean } | null;

export function monthsOf(dates: string[]): string[] {
  return Array.from(new Set(dates.map((d) => d.slice(0, 7)))).sort();
}

// Weeks run Monday to Sunday. Cells outside the month are null.
export function monthWeeks(month: string, offered: Set<string>): MonthCell[][] {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: MonthCell[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysIn; day++) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    cells.push({ date, day, offered: offered.has(date) });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: MonthCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
