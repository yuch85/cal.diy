import { afterEach, describe, expect, it, vi } from "vitest";

const getBusyCalendarTimesMock = vi.fn();

const prismaMock = {
  courseCohort: { findUnique: vi.fn() },
  credential: { findMany: vi.fn() },
  selectedCalendar: { findMany: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

vi.mock("@calcom/features/calendars/lib/CalendarManager", () => ({
  getBusyCalendarTimes: getBusyCalendarTimesMock,
}));

vi.mock("@calcom/lib/logger", () => ({
  default: { getSubLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));

describe("busyEventsToIntervals", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("converts a UTC event to cohort wall-clock minutes", async () => {
    const { busyEventsToIntervals } = await import("./instructorCalendarBusy");
    // 10:15-11:45 Asia/Singapore = 02:15-03:45 UTC.
    const out = busyEventsToIntervals(
      [{ start: "2027-01-05T02:15:00Z", end: "2027-01-05T03:45:00Z" }],
      "Asia/Singapore"
    );
    expect(out).toEqual([{ date: "2027-01-05", startMin: 615, endMin: 705 }]);
  });

  it("splits an event crossing midnight into one row per date", async () => {
    const { busyEventsToIntervals } = await import("./instructorCalendarBusy");
    // 23:30-00:30 Asia/Singapore across 5/6 Jan.
    const out = busyEventsToIntervals(
      [{ start: "2027-01-05T15:30:00Z", end: "2027-01-05T16:30:00Z" }],
      "Asia/Singapore"
    );
    expect(out).toEqual([
      { date: "2027-01-05", startMin: 1410, endMin: 1440 },
      { date: "2027-01-06", startMin: 0, endMin: 30 },
    ]);
  });

  it("rounds end seconds up so a trailing partial minute still overlaps", async () => {
    const { busyEventsToIntervals } = await import("./instructorCalendarBusy");
    // Ends 11:00:30 SGT: a session starting 11:00 must still count as busy.
    const out = busyEventsToIntervals(
      [{ start: "2027-01-05T02:30:00Z", end: "2027-01-05T03:00:30Z" }],
      "Asia/Singapore"
    );
    expect(out).toEqual([{ date: "2027-01-05", startMin: 630, endMin: 661 }]);
  });

  it("skips invalid or zero-length events", async () => {
    const { busyEventsToIntervals } = await import("./instructorCalendarBusy");
    const out = busyEventsToIntervals(
      [
        { start: "not-a-date", end: "2027-01-05T03:00:00Z" },
        { start: "2027-01-05T03:00:00Z", end: "2027-01-05T03:00:00Z" },
        { start: "2027-01-05T04:00:00Z", end: "2027-01-05T03:00:00Z" },
      ],
      "Asia/Singapore"
    );
    expect(out).toEqual([]);
  });
});

describe("getInstructorCalendarBusy", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  function baseFixtures() {
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.credential.findMany.mockResolvedValue([{ id: 9, type: "google_calendar", invalid: false }]);
    prismaMock.selectedCalendar.findMany.mockResolvedValue([{ externalId: "primary", integration: "google_calendar" }]);
  }

  it("is a no-op with no candidate dates (no DB or calendar calls)", async () => {
    const { getInstructorCalendarBusy } = await import("./instructorCalendarBusy");
    const out = await getInstructorCalendarBusy(1, 7, []);
    expect(out).toEqual([]);
    expect(prismaMock.credential.findMany).not.toHaveBeenCalled();
    expect(getBusyCalendarTimesMock).not.toHaveBeenCalled();
  });

  it("is a graceful no-op when no calendar is connected (no credentials)", async () => {
    const { getInstructorCalendarBusy } = await import("./instructorCalendarBusy");
    baseFixtures();
    prismaMock.credential.findMany.mockResolvedValue([]);
    const out = await getInstructorCalendarBusy(1, 7, ["2027-01-05"]);
    expect(out).toEqual([]);
    expect(getBusyCalendarTimesMock).not.toHaveBeenCalled();
  });

  it("is a graceful no-op when no calendars are selected for conflict checking", async () => {
    const { getInstructorCalendarBusy } = await import("./instructorCalendarBusy");
    baseFixtures();
    prismaMock.selectedCalendar.findMany.mockResolvedValue([]);
    const out = await getInstructorCalendarBusy(1, 7, ["2027-01-05"]);
    expect(out).toEqual([]);
    expect(getBusyCalendarTimesMock).not.toHaveBeenCalled();
  });

  it("is a graceful no-op when the calendar fetch throws", async () => {
    const { getInstructorCalendarBusy } = await import("./instructorCalendarBusy");
    baseFixtures();
    getBusyCalendarTimesMock.mockRejectedValue(new Error("google down"));
    const out = await getInstructorCalendarBusy(1, 7, ["2027-01-05"]);
    expect(out).toEqual([]);
  });

  it("is a graceful no-op when the calendar fetch reports failure", async () => {
    const { getInstructorCalendarBusy } = await import("./instructorCalendarBusy");
    baseFixtures();
    getBusyCalendarTimesMock.mockResolvedValue({
      success: false,
      data: [{ start: "2027-01-04T16:00:00Z", end: "2027-01-05T16:00:00Z", source: "error-placeholder" }],
    });
    const out = await getInstructorCalendarBusy(1, 7, ["2027-01-05"]);
    expect(out).toEqual([]);
  });

  it("queries freebusy over the cohort-wall-clock range of the candidate dates", async () => {
    const { getInstructorCalendarBusy } = await import("./instructorCalendarBusy");
    baseFixtures();
    getBusyCalendarTimesMock.mockResolvedValue({ success: true, data: [] });
    await getInstructorCalendarBusy(1, 7, ["2027-01-10", "2027-01-05"]);
    const [, dateFrom, dateTo, selectedCalendars] = getBusyCalendarTimesMock.mock.calls[0];
    expect(dateFrom).toBe("2027-01-04T16:00:00.000Z"); // 2027-01-05 00:00 SGT
    expect(dateTo).toBe("2027-01-10T15:59:00.000Z"); // 2027-01-10 23:59 SGT
    expect(selectedCalendars).toHaveLength(1);
  });

  it("returns converted busy intervals on success", async () => {
    const { getInstructorCalendarBusy } = await import("./instructorCalendarBusy");
    baseFixtures();
    getBusyCalendarTimesMock.mockResolvedValue({
      success: true,
      data: [{ start: "2027-01-05T02:00:00Z", end: "2027-01-05T03:30:00Z" }],
    });
    const out = await getInstructorCalendarBusy(1, 7, ["2027-01-05"]);
    expect(out).toEqual([{ date: "2027-01-05", startMin: 600, endMin: 690 }]);
  });
});
