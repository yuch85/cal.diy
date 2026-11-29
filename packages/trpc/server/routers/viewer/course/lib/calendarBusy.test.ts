import { describe, expect, it } from "vitest";
import { checkItemsAgainstCalendar, unconnectedBusyPort, type CalendarBusyPort } from "./calendarBusy";

const d = (h: number, m = 0) => new Date(Date.UTC(2030, 0, 1, h, m));
const fake = (busy: { start: Date; end: Date }[]): CalendarBusyPort => ({ readBusy: async () => ({ status: "ok", busy }) });

describe("checkItemsAgainstCalendar", () => {
  it("passes when nothing overlaps", async () => {
    expect(await checkItemsAgainstCalendar(fake([{ start: d(9), end: d(10) }]), [{ start: d(10), end: d(12) }], { requireConnection: true })).toEqual({ ok: true });
  });
  it("uses the item's actual length: a 3h item overlaps a late busy block a 90min item would miss", async () => {
    const busy = fake([{ start: d(11), end: d(12) }]);
    expect((await checkItemsAgainstCalendar(busy, [{ start: d(9), end: d(10, 30) }], { requireConnection: true })).ok).toBe(true);
    expect(await checkItemsAgainstCalendar(busy, [{ start: d(9), end: d(12) }], { requireConnection: true })).toEqual({ ok: false, code: "CALENDAR_CONFLICT", conflicts: [0] });
  });
  it("reports which items conflict", async () => {
    const r = await checkItemsAgainstCalendar(fake([{ start: d(14), end: d(15) }]), [{ start: d(9), end: d(10) }, { start: d(14), end: d(16) }], { requireConnection: true });
    expect(r).toEqual({ ok: false, code: "CALENDAR_CONFLICT", conflicts: [1] });
  });
  it("refuses when unconnected and a connection is required", async () => {
    expect(await checkItemsAgainstCalendar(unconnectedBusyPort, [{ start: d(9), end: d(10) }], { requireConnection: true })).toEqual({ ok: false, code: "CALENDAR_UNCONNECTED" });
  });
  it("refuses when the read throws or errors", async () => {
    const boom: CalendarBusyPort = { readBusy: async () => { throw new Error("x"); } };
    expect(await checkItemsAgainstCalendar(boom, [{ start: d(9), end: d(10) }], { requireConnection: true })).toEqual({ ok: false, code: "CALENDAR_READ_FAILED" });
  });
  it("rejects zero-length items", async () => {
    await expect(checkItemsAgainstCalendar(fake([]), [{ start: d(9), end: d(9) }], { requireConnection: true })).rejects.toThrow();
  });
});
