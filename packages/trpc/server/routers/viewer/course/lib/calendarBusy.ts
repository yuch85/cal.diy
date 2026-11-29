// Read-only instructor-calendar busy port. Branch-only, not wired into any handler.
// No Google connection exists yet; the default state is "unconnected", which callers must treat as an
// explicit state, never as "no conflicts".

export type Interval = { start: Date; end: Date };

export type BusyReadResult =
  | { status: "ok"; busy: Interval[] }
  | { status: "unconnected" }
  | { status: "error"; reason: string };

export interface CalendarBusyPort {
  /** Fresh read of busy intervals overlapping [from, to). Must not cache across calls. */
  readBusy(from: Date, to: Date): Promise<BusyReadResult>;
}

export type ConflictCheck =
  | { ok: true }
  | { ok: false; code: "CALENDAR_UNCONNECTED" | "CALENDAR_READ_FAILED" | "CALENDAR_CONFLICT"; conflicts?: number[] };

export const unconnectedBusyPort: CalendarBusyPort = {
  readBusy: async () => ({ status: "unconnected" }),
};

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/**
 * Compare each item's ACTUAL interval (its own start and end) against fresh busy time.
 * Call at propose and again at confirm. An unconnected or failed read refuses; it never passes silently.
 * requireConnection=false is only for an explicitly calendar-less mode and must be chosen by the caller.
 */
export async function checkItemsAgainstCalendar(
  port: CalendarBusyPort,
  items: Interval[],
  opts: { requireConnection: boolean }
): Promise<ConflictCheck> {
  if (items.length === 0) return { ok: true };
  for (const it of items) if (!(it.start < it.end)) throw new Error("Invalid item interval");
  const from = new Date(Math.min(...items.map((i) => i.start.getTime())));
  const to = new Date(Math.max(...items.map((i) => i.end.getTime())));
  const res = await port.readBusy(from, to).catch((e: unknown) => ({
    status: "error" as const,
    reason: e instanceof Error ? e.message : "read failed",
  }));
  if (res.status === "unconnected") return opts.requireConnection ? { ok: false, code: "CALENDAR_UNCONNECTED" } : { ok: true };
  if (res.status === "error") return { ok: false, code: "CALENDAR_READ_FAILED" };
  const conflicts = items.flatMap((it, idx) => (res.busy.some((b) => overlaps(it, b)) ? [idx] : []));
  return conflicts.length ? { ok: false, code: "CALENDAR_CONFLICT", conflicts } : { ok: true };
}
