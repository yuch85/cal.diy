// @vitest-environment node
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { findValidApiKey } = vi.hoisted(() => ({ findValidApiKey: vi.fn() }));
vi.mock("@calcom/features/api-keys-legacy/api-keys/lib/findValidApiKey", () => ({ default: findValidApiKey }));

import { createServer, request as httpRequest, type Server } from "node:http";

import { createHTTPHandler } from "@trpc/server/adapters/standalone";

import { createContext } from "../createContext";
import { courseRouter } from "../routers/viewer/course/_router";
import { resolveAgentSession } from "./resolveAgentSession";

// Real HTTP over a TCP socket against the same router and the same
// auth resolver the Next route mounts (apps/web/pages/api/course-agent).
// Only auth-negative paths run here (they stop before any database
// read); the positive path and cohort checks are proven against a real
// database by the real-DB harness.
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer(
    createHTTPHandler({
      router: courseRouter,
      createContext: (opts) =>
        createContext(opts as never, async () => resolveAgentSession(opts.req.headers.authorization)),
    })
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());


// Plain node http client: a real TCP request, independent of any
// fetch mock the shared test setup installs.
function call(method: "GET" | "POST", path: string, headers: Record<string, string> = {}, body?: string) {
  return new Promise<{ status: number; text: string }>((resolveCall, reject) => {
    const req = httpRequest(base + path, { method, headers }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolveCall({ status: res.statusCode ?? 0, text }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

const post = (headers: Record<string, string> = {}) =>
  call(
    "POST",
    "/lessons.setMeetingUrls",
    { "content-type": "application/json", ...headers },
    JSON.stringify({ cohortId: 1, lessonIds: [1], meetingUrl: "https://meet.example.com/a" })
  );

describe("course agent API over real HTTP: auth negatives", () => {
  it("no Authorization header -> 401, key store never consulted", async () => {
    const r = await post();
    expect(r.status).toBe(401);
    expect(r.text).toContain("UNAUTHORIZED");
    expect(findValidApiKey).not.toHaveBeenCalled();
  });

  it("malformed header -> 401", async () => {
    expect((await post({ authorization: "Basic abc" })).status).toBe(401);
  });

  it("unknown / expired / revoked key -> 401", async () => {
    findValidApiKey.mockResolvedValue(null);
    expect((await post({ authorization: "Bearer nope" })).status).toBe(401);
  });

  it("team-scoped and app-scoped keys -> 401", async () => {
    findValidApiKey.mockResolvedValue({ userId: 7, teamId: 3, appId: null });
    expect((await post({ authorization: "Bearer k" })).status).toBe(401);
    findValidApiKey.mockResolvedValue({ userId: 7, teamId: null, appId: "zapier" });
    expect((await post({ authorization: "Bearer k" })).status).toBe(401);
  });

  it("a read also needs the key (GET listMine without header -> 401)", async () => {
    const r = await call("GET", "/cohorts.listMine");
    expect(r.status).toBe(401);
  });
});
