import { participantCalendarIcsHandler } from "@calcom/trpc/server/routers/publicViewer/course/calendarIcs.handler";

// GET /course/join/<token>/calendar.ics - the participant's own sessions as
// an iCalendar file. The token is the same bearer link as the dashboard page;
// every failure is the same bare 404 so link validity is not enumerable, and
// nothing about the token is logged or echoed.
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  try {
    const body = await participantCalendarIcsHandler({ input: { token } });
    return new Response(body, {
      status: 200,
      headers: {
        ...HEADERS,
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'attachment; filename="course-calendar.ics"',
      },
    });
  } catch {
    return new Response("Not found", { status: 404, headers: HEADERS });
  }
}
