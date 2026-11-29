// @vitest-environment node
// Real database + the SHIPPED Next route (apps/web/pages/api/course-participant)
// + the real participant token lookup. Skipped unless COURSE_REAL_DB=1 and
// DATABASE_URL points at a migrated scratch database. Fixture tokens only.
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { hashAPIKey } from "@calcom/features/api-keys-legacy/api-keys/lib/apiKeys";
import prisma from "@calcom/prisma";

import { callParticipant } from "../../../../apps/web/modules/course/participantApi";
import route from "../../../../apps/web/pages/api/course-participant/[trpc]";
import { hashParticipantToken } from "../routers/viewer/course/lib/tokens";

const run = process.env.COURSE_REAL_DB === "1";
const spec = JSON.parse(readFileSync(resolve(__dirname, "../../../../docs/openapi/course-participant.json"), "utf8"));

let server: Server;
let base = "";

// Client built only from the OpenAPI document: path and POST body shape
// come from the document; the token goes in the Authorization header.
function callOp(opId: string, input: unknown, token?: string, method = "POST") {
  const path = Object.keys(spec.paths).find((p) => spec.paths[p].post.operationId === opId);
  if (!path) throw new Error(`operation not in OpenAPI: ${opId}`);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Promise<{ status: number; headers: IncomingMessage["headers"]; json: any; url: string }>((res, rej) => {
    const r = httpRequest(base + path, { method, headers }, (m) => {
      let t = "";
      m.on("data", (c) => (t += c));
      m.on("end", () => res({ status: m.statusCode ?? 0, headers: m.headers, json: t ? JSON.parse(t) : null, url: path }));
    });
    r.on("error", rej);
    if (method === "POST") r.write(JSON.stringify({ json: input }));
    r.end();
  });
}

const tag = `partreal${Date.now()}`;
const T = (n: string) => `tok_${tag}_${n}`;
const ids: Record<string, number> = {};

describe.skipIf(!run)("course participant route: shipped route + real DB", () => {
  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", async () => {
        const u = new URL(req.url ?? "/", "http://x");
        const r = req as unknown as { query: unknown; body: unknown };
        const q: Record<string, string> = { trpc: decodeURIComponent(u.pathname.replace("/api/course-participant/", "")) };
        u.searchParams.forEach((v, k) => (q[k] = v));
        r.query = q;
        const raw = Buffer.concat(chunks).toString();
        r.body = raw ? JSON.parse(raw) : undefined;
        // Next adds these two helpers to the response in production.
        const rs = res as unknown as { status: (n: number) => unknown; json: (o: unknown) => void };
        rs.status = (n: number) => {
          res.statusCode = n;
          return res;
        };
        rs.json = (o: unknown) => {
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(o));
        };
        await (route as unknown as (a: unknown, b: unknown) => Promise<void>)(req, res);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const inst = await prisma.user.create({ data: { email: `${tag}.i@example.test`, username: `${tag}i` } });
    await prisma.apiKey.create({ data: { userId: inst.id, hashedKey: hashAPIKey(`cal_${tag}_inst`) } });
    const cohort = await prisma.courseCohort.create({ data: { name: `${tag}C` } });
    const mem = (n: string, email: string | null) =>
      prisma.courseMembership.create({ data: { cohortId: cohort.id, role: "STUDENT", displayName: n, email } });
    const [a, b, rev, exp] = await Promise.all([mem("A", null), mem("B", "b@example.test"), mem("R", null), mem("E", null)]);
    ids.a = a.id;
    ids.b = b.id;
    const link = (membershipId: number, n: string, extra: object = {}) =>
      prisma.courseParticipantLink.create({ data: { membershipId, tokenHash: hashParticipantToken(T(n)), ...extra } });
    await link(a.id, "a");
    await link(b.id, "b");
    await link(rev.id, "rev", { revokedAt: new Date() });
    await link(exp.id, "exp", { expiresAt: new Date(Date.now() - 60_000) });
  });

  afterAll(async () => {
    server?.close();
    await prisma.$disconnect();
  });

  const email = async (id: number) => (await prisma.courseMembership.findUnique({ where: { id } }))?.email ?? null;

  it("valid token: dashboard reads and setEmail writes only that participant; no-store; token not in any URL", async () => {
    const d = await callOp("dashboard", {}, T("a"));
    expect(d.status).toBe(200);
    expect(d.headers["cache-control"]).toContain("no-store");
    expect(d.url).not.toContain("tok_");
    expect(JSON.stringify(d.json)).toContain(`${tag}C`);
    const s = await callOp("setEmail", { email: "a.new@example.test" }, T("a"));
    expect(s.status).toBe(200);
    expect(await email(ids.a)).toBe("a.new@example.test");
    expect(await email(ids.b)).toBe("b@example.test"); // other participant untouched
  });

  it("missing, unknown, revoked, expired tokens and an instructor API key are all 401; nothing written", async () => {
    for (const t of [undefined, "garbage", T("rev"), T("exp"), `cal_${tag}_inst`]) {
      const r = await callOp("setEmail", { email: "evil@example.test" }, t);
      expect(r.status, String(t)).toBe(401);
      expect(r.headers["cache-control"]).toContain("no-store");
    }
    expect(await email(ids.a)).toBe("a.new@example.test");
    expect(await email(ids.b)).toBe("b@example.test");
  });

  it("token in the body, GET, and unknown operations are refused before any lookup", async () => {
    const withBody = await callOp("setEmail", { email: "x@example.test", token: T("b") }, T("a"));
    expect(withBody.status).toBe(400);
    expect(await email(ids.b)).toBe("b@example.test");
    const get = await callOp("dashboard", {}, T("a"), "GET");
    expect(get.status).toBe(405);
    const r = await new Promise<number>((res) => {
      const q = httpRequest(`${base}/api/course-participant/cohorts.myDashboard`, { method: "POST", headers: { authorization: `Bearer ${T("a")}` } }, (m) => res(m.statusCode ?? 0));
      q.end();
    });
    expect(r).toBe(404);
  });

  it("the portal's own client (participantApi) works against the shipped route: dashboard, then a 401 for a bad token", async () => {
    // The shared vitest setup replaces global fetch, so route the portal
    // client's fetch over a real socket to the shipped route.
    vi.stubGlobal(
      "fetch",
      (u: string, init?: RequestInit) =>
        new Promise<Response>((res, rej) => {
          const r = httpRequest(base + u, { method: init?.method, headers: init?.headers as Record<string, string> }, (m) => {
            let t = "";
            m.on("data", (c) => (t += c));
            m.on("end", () => res(new Response(t, { status: m.statusCode ?? 0 })));
          });
          r.on("error", rej);
          r.end(init?.body as string);
        })
    );
    try {
      const d = await callParticipant<{ cohortName: string }>("dashboard", T("a"), {});
      expect(d.cohortName).toBe(`${tag}C`);
      await expect(callParticipant("dashboard", "garbage", {})).rejects.toMatchObject({ data: { httpStatus: 401 } });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
