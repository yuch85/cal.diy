import { describe, expect, it } from "vitest";
import {
  buildIcs,
  escapeText,
  foldLine,
  type IcsLesson,
  zonedToUtc,
} from "./ics";

const now = new Date("2026-11-30T00:00:00Z");
const lesson = (o: Partial<IcsLesson>): IcsLesson => ({
  lessonId: 1,
  phase: "BASIC",
  position: 1,
  title: "Intro",
  meetingUrl: null,
  state: "SCHEDULED",
  date: "2026-12-03",
  startTime: "10:00",
  endTime: "11:30",
  ...o,
});
const build = (lessons: IcsLesson[], extra = {}) =>
  buildIcs({
    cohortId: 7,
    cohortName: "Angel Academy",
    timezone: "Asia/Singapore",
    lessons,
    now,
    ...extra,
  });

describe("ics", () => {
  it("converts Singapore wall time to the right UTC instant", () => {
    expect(
      zonedToUtc("2026-12-03", "10:00", "Asia/Singapore").toISOString()
    ).toBe("2026-12-03T02:00:00.000Z");
    expect(
      zonedToUtc("2026-12-03", "15:00", "Asia/Singapore").toISOString()
    ).toBe("2026-12-03T07:00:00.000Z");
  });
  it("is DST-safe for a zone with DST", () => {
    expect(
      zonedToUtc("2026-07-01", "10:00", "Europe/London").toISOString()
    ).toBe("2026-07-01T09:00:00.000Z");
    expect(
      zonedToUtc("2026-12-01", "10:00", "Europe/London").toISOString()
    ).toBe("2026-12-01T10:00:00.000Z");
  });
  it("writes one confirmed event with a stable UID and CRLF lines", () => {
    const s = build([lesson({})]);
    expect(s.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(s.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(s).toContain("UID:course-7-lesson-1@cal.diy");
    expect(s).toContain("DTSTART:20261203T020000Z");
    expect(s).toContain("DTEND:20261203T033000Z");
    expect(s).toContain("STATUS:CONFIRMED");
    expect(s.split("BEGIN:VEVENT").length - 1).toBe(1);
    expect(/[^\r]\n/.test(s)).toBe(false);
  });
  it("skips unscheduled lessons, marks cancelled ones, keeps held ones", () => {
    const s = build([
      lesson({
        lessonId: 1,
        state: "UNSCHEDULED",
        date: null,
        startTime: null,
        endTime: null,
      }),
      lesson({ lessonId: 2, state: "CANCELLED", title: "Two" }),
      lesson({
        lessonId: 3,
        state: "HELD",
        date: "2026-12-04",
        title: "Three",
      }),
    ]);
    expect(s).not.toContain("lesson-1@");
    expect(s).toMatch(/UID:course-7-lesson-2@cal.diy[\s\S]*?STATUS:CANCELLED/);
    expect(s).toContain("SUMMARY:CANCELLED: Angel Academy: Two");
    expect(s).toContain("lesson-3@");
  });
  it("orders events chronologically and escapes text", () => {
    const s = build([
      lesson({ lessonId: 2, date: "2026-12-08", title: "B" }),
      lesson({
        lessonId: 1,
        date: "2026-12-03",
        title: "A, with; comma\\slash\nnewline",
      }),
    ]);
    expect(s.indexOf("lesson-1@")).toBeLessThan(s.indexOf("lesson-2@"));
    expect(s).toContain("A\\, with\\; comma\\\\slash\\nnewline");
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
  });
  it("folds long lines at 75 octets without splitting a character", () => {
    const folded = foldLine(`SUMMARY:${"é".repeat(100)}`);
    for (const l of folded.split("\r\n"))
      expect(Buffer.byteLength(l, "utf8")).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(`SUMMARY:${"é".repeat(100)}`);
  });
  it("includes only http(s) meeting links and never anything else", () => {
    const ok = build([lesson({ meetingUrl: "https://meet.example.test/x" })]);
    expect(ok).toContain("URL:https://meet.example.test/x");
    const bad = build([lesson({ meetingUrl: "javascript:alert(1)" })]);
    expect(bad).not.toContain("URL:");
    expect(bad).not.toContain("javascript");
  });
  it("SEQUENCE is the generation time so a later download supersedes an earlier one", () => {
    const a = buildIcs({
      cohortId: 7,
      cohortName: "X",
      timezone: "Asia/Singapore",
      lessons: [lesson({})],
      now,
    });
    const b = buildIcs({
      cohortId: 7,
      cohortName: "X",
      timezone: "Asia/Singapore",
      lessons: [lesson({})],
      now: new Date(now.getTime() + 60000),
    });
    const seq = (s: string) => Number(/SEQUENCE:(\d+)/.exec(s)?.[1]);
    expect(seq(b)).toBeGreaterThan(seq(a));
    expect(seq(a)).toBeLessThan(2 ** 31);
  });
  it("an empty schedule is still a valid calendar", () => {
    const s = build([]);
    expect(s).toContain("BEGIN:VCALENDAR");
    expect(s).not.toContain("BEGIN:VEVENT");
  });
});
