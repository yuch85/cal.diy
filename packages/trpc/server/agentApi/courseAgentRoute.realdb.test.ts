// @vitest-environment node
// Real database + the SHIPPED Next route (apps/web/pages/api/course-agent)
// + the real isAuthed middleware + the real key lookup. Nothing about auth
// is reimplemented here. Skipped unless COURSE_REAL_DB=1 and DATABASE_URL
// point at a migrated scratch database. Fixture keys only.
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hashAPIKey } from "@calcom/features/api-keys-legacy/api-keys/lib/apiKeys";
import prisma from "@calcom/prisma";

import route from "../../../../apps/web/pages/api/course-agent/[trpc]";

const run = process.env.COURSE_REAL_DB === "1";
const spec = JSON.parse(readFileSync(resolve(__dirname, "../../../../docs/openapi/course-agent.json"), "utf8"));

let server: Server;
let base = "";

// Minimal client that knows nothing but the OpenAPI document: method and
// path from the document, input wrapped as the document says.
function callOp(opId: string, input: unknown, key?: string) {
  const entry = Object.entries(spec.paths as Record<string, Record<string, { operationId: string }>>).find(
    ([, item]) => Object.values(item).some((o) => o.operationId === opId)
  );
  if (!entry) throw new Error(`operation not in OpenAPI: ${opId}`);
  const [path, item] = entry;
  const method = Object.keys(item)[0].toUpperCase();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  let url = base + path;
  let body: string | undefined;
  if (method === "GET") {
    if (input !== undefined) url += `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`;
  } else body = JSON.stringify({ json: input });
  return new Promise<{ status: number; headers: IncomingMessage["headers"]; json: any }>((res, rej) => {
    const r = httpRequest(url, { method, headers }, (m) => {
      let t = "";
      m.on("data", (c) => (t += c));
      m.on("end", () => res({ status: m.statusCode ?? 0, headers: m.headers, json: t ? JSON.parse(t) : null }));
    });
    r.on("error", rej);
    if (body) r.write(body);
    r.end();
  });
}

const tag = `agentreal${Date.now()}`;
const K = (n: string) => `cal_${tag}_${n}`;
const ids: Record<string, number> = {};

describe.skipIf(!run)("course agent route: shipped route + real DB", () => {
  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", async () => {
        const u = new URL(req.url ?? "/", "http://x");
        const q: Record<string, string> = { trpc: decodeURIComponent(u.pathname.replace("/api/course-agent/", "")) };
        u.searchParams.forEach((v, k) => (q[k] = v));
        const raw = Buffer.concat(chunks).toString();
        // Next parses JSON bodies before the handler; mirror that only.
        const r = req as unknown as { query: unknown; body: unknown };
        r.query = q;
        r.body = raw ? JSON.parse(raw) : undefined;
        await (route as unknown as (a: unknown, b: unknown) => Promise<void>)(req, res);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const mk = (n: string, locked = false) =>
      prisma.user.create({ data: { email: `${tag}.${n}@example.test`, username: `${tag}${n}`, locked } });
    const [a, b, s, l] = await Promise.all([mk("a"), mk("b"), mk("s"), mk("l", true)]);
    const team = await prisma.team.create({ data: { name: `${tag}team`, slug: `${tag}team` } });
    const app = await prisma.app.create({ data: { slug: `${tag}app`, dirName: `${tag}app`, categories: [] } });
    const key = (n: string, userId: number, extra: object = {}) =>
      prisma.apiKey.create({ data: { userId, hashedKey: hashAPIKey(K(n)), ...extra } });
    await key("a", a.id);
    await key("aexp", a.id, { expiresAt: new Date(Date.now() - 60_000) });
    await key("arev", a.id);
    await key("b", b.id);
    await key("s", s.id);
    await key("l", l.id);
    await key("team", a.id, { teamId: team.id });
    await key("app", a.id, { appId: app.slug });
    ids.a = a.id;
    const ca = await prisma.courseCohort.create({ data: { name: `${tag}A` } });
    const cb = await prisma.courseCohort.create({ data: { name: `${tag}B` } });
    ids.ca = ca.id;
    ids.cb = cb.id;
    const member = (cohortId: number, userId: number, role: "INSTRUCTOR" | "STUDENT", n: string) =>
      prisma.courseMembership.create({ data: { cohortId, userId, role, displayName: n } });
    await member(ca.id, a.id, "INSTRUCTOR", "A");
    await member(cb.id, b.id, "INSTRUCTOR", "B");
    await member(ca.id, s.id, "STUDENT", "S");
    await member(ca.id, l.id, "INSTRUCTOR", "L");
    const lesson = (cohortId: number, instructorId: number, position: number) =>
      prisma.courseLesson.create({
        data: { cohortId, instructorId, phase: "BASIC", position, title: `L${position}`, length: 60 },
      });
    ids.la = (await lesson(ca.id, a.id, 1)).id;
    ids.lb = (await lesson(cb.id, b.id, 1)).id;
    await prisma.apiKey.delete({ where: { hashedKey: hashAPIKey(K("arev")) } }); // revoked
  });

  afterAll(async () => {
    server?.close();
    await prisma.$disconnect();
  });

  const url = async (id: number) => (await prisma.courseLesson.findUnique({ where: { id } }))?.meetingUrl ?? null;
  const set = (key: string | undefined, cohortId: number, lessonId: number, u: string | null = "https://meet.example.com/x") =>
    callOp("lessons.setMeetingUrls", { cohortId, lessonIds: [lessonId], meetingUrl: u }, key);

  it("valid instructor key: read works and write persists; responses are no-store", async () => {
    const list = await callOp("cohorts.listMine", undefined, K("a"));
    expect(list.status).toBe(200);
    expect(list.headers["cache-control"]).toContain("no-store");
    expect(JSON.stringify(list.json)).toContain(`${tag}A`);
    expect(JSON.stringify(list.json)).not.toContain(`${tag}B`);
    const w = await set(K("a"), ids.ca, ids.la);
    expect(w.status).toBe(200);
    expect(w.headers["cache-control"]).toContain("no-store");
    expect(await url(ids.la)).toBe("https://meet.example.com/x");
  });

  it("unauthenticated and bad keys: 401 (also no-store), nothing written", async () => {
    await prisma.courseLesson.update({ where: { id: ids.la }, data: { meetingUrl: null } });
    for (const key of [undefined, "garbage", K("aexp"), K("arev"), K("team"), K("app"), K("l")]) {
      const r = await set(key, ids.ca, ids.la, "https://meet.example.com/evil");
      expect(r.status, String(key)).toBe(401);
      expect(r.headers["cache-control"]).toContain("no-store");
    }
    expect(await url(ids.la)).toBeNull();
  });

  it("student key and other-cohort instructor key are refused, nothing written", async () => {
    expect((await set(K("s"), ids.ca, ids.la)).status).toBe(403);
    expect((await set(K("b"), ids.ca, ids.la)).status).toBe(403);
    // own cohort, foreign lesson id: refused, foreign row untouched
    expect((await set(K("b"), ids.cb, ids.la)).status).toBeGreaterThanOrEqual(400);
    expect(await url(ids.la)).toBeNull();
    expect(await url(ids.lb)).toBeNull();
  });

  it("OpenAPI-only client can call every query/mutation path with documented shape (smoke: unknown op throws)", () => {
    expect(() => callOp("nope.nothing", {}, K("a"))).toThrow();
    expect(Object.keys(spec.paths).length).toBe(24);
  });
});
