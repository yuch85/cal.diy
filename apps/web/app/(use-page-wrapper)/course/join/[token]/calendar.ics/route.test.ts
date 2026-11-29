import { beforeEach, describe, expect, it, vi } from "vitest";

const handler = vi.fn();
let failWith: Error | null = null;
vi.mock(
  "@calcom/trpc/server/routers/publicViewer/course/calendarIcs.handler",
  () => ({
    participantCalendarIcsHandler: async (a: unknown) => {
      if (failWith) throw failWith;
      return handler(a);
    },
  })
);

import { GET } from "./route";

const call = (token: string) =>
  GET(new Request("http://x/course/join/t/calendar.ics"), {
    params: Promise.resolve({ token }),
  });

describe("GET calendar.ics", () => {
  beforeEach(() => {
    handler.mockReset();
    failWith = null;
  });

  it("serves the file as a private, uncached attachment", async () => {
    handler.mockResolvedValue("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
    const r = await call("secret-token");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(r.headers.get("content-disposition")).toContain("attachment");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(handler).toHaveBeenCalledWith({ input: { token: "secret-token" } });
    expect(await r.text()).not.toContain("secret-token");
  });

  it("every failure is the same bare 404 that never echoes the token", async () => {
    failWith = new Error("boom secret-token");
    const r = await call("secret-token");
    expect(r.status).toBe(404);
    const body = await r.text();
    expect(body).toBe("Not found");
    expect(r.headers.get("cache-control")).toContain("no-store");
  });
});
