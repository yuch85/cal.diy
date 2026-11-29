// RFC 5545 calendar file for a participant's course sessions (YC, 29 Nov
// 2026 12:22: students must be able to add sessions to their own calendar
// by ICS or an equivalent). Pure: no DB, no network, no clock except the
// `now` the caller passes. Only what the participant's own dashboard
// already shows goes in: title, time, meeting link. No other people, no
// email addresses, no tokens.
//
// Times are written as UTC instants converted from the cohort timezone, so
// no VTIMEZONE block is needed and every client reads the same moment.
// UID is stable per lesson, so re-importing after a reschedule updates the
// same event. There is no stored revision on an assignment, so SEQUENCE is
// the generation time (seconds since 2026-01-01): every download supersedes
// the earlier ones, including after a cancel or a restore.

export type IcsLesson = {
  lessonId: number;
  phase: "BASIC" | "ADVANCED";
  position: number;
  kind?: "LESSON" | "EVENT";
  title: string;
  meetingUrl: string | null;
  state: "SCHEDULED" | "HELD" | "CANCELLED" | "UNSCHEDULED";
  date: string | null; // YYYY-MM-DD, cohort timezone
  startTime: string | null; // HH:MM, cohort timezone
  endTime: string | null;
};

export type IcsInput = {
  cohortId: number;
  cohortName: string;
  timezone: string;
  lessons: IcsLesson[];
  now: Date;
};

const SEQ_EPOCH_MS = Date.UTC(2026, 0, 1);
const PHASE_LABEL = { BASIC: "Basic", ADVANCED: "Advanced" } as const;

export function escapeText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

// Fold to 75 octets per line (UTF-8 aware, never splits a code point).
export function foldLine(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, "utf8");
    if (bytes + n > limit) {
      out.push(cur);
      cur = " ";
      bytes = 1;
      limit = 75;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n");
}

// Wall-clock date+time in `timezone` -> UTC instant. DST-safe: the offset is
// read at that instant, then verified by a round trip.
export function zonedToUtc(date: string, hhmm: string, timezone: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const wantLocal = Date.UTC(y, mo - 1, d, h, mi);
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const localOf = (utc: number): number => {
    const p = Object.fromEntries(
      fmt.formatToParts(new Date(utc)).map((x) => [x.type, x.value])
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  };
  let utc = wantLocal - (localOf(wantLocal) - wantLocal);
  utc = wantLocal - (localOf(utc) - utc);
  return new Date(utc);
}

function stamp(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function safeHttpUrl(u: string | null): string | null {
  if (!u) return null;
  try {
    const p = new URL(u);
    return p.protocol === "https:" || p.protocol === "http:"
      ? p.toString()
      : null;
  } catch {
    return null;
  }
}

export function buildIcs(input: IcsInput): string {
  const seq = Math.max(
    0,
    Math.floor((input.now.getTime() - SEQ_EPOCH_MS) / 1000)
  );
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Cal.diy course calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  lines.push(`X-WR-CALNAME:${escapeText(input.cohortName)}`);
  const events = input.lessons
    .filter(
      (l) => l.state !== "UNSCHEDULED" && l.date && l.startTime && l.endTime
    )
    .sort((a, b) =>
      `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`)
    );
  for (const l of events) {
    const start = zonedToUtc(
      l.date as string,
      l.startTime as string,
      input.timezone
    );
    const end = zonedToUtc(
      l.date as string,
      l.endTime as string,
      input.timezone
    );
    const url = safeHttpUrl(l.meetingUrl);
    const cancelled = l.state === "CANCELLED";
    const desc = [
      l.kind === "EVENT" ? `${PHASE_LABEL[l.phase]} phase.` : `${PHASE_LABEL[l.phase]} phase, session ${l.position}.`,
      url ? `Meeting link: ${url}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:course-${input.cohortId}-lesson-${l.lessonId}@cal.diy`,
      `DTSTAMP:${stamp(input.now)}`,
      `SEQUENCE:${seq}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${escapeText(
        `${cancelled ? "CANCELLED: " : ""}${input.cohortName}: ${l.title}`
      )}`,
      `DESCRIPTION:${escapeText(desc)}`,
      `STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`,
      "TRANSP:OPAQUE"
    );
    if (url) lines.push(`URL:${url}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
