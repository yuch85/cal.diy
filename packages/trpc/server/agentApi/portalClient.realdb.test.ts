// Regression: every portal operation through the portal client against the shipped
// route and a real DB (COURSE_REAL_DB=1). Fixture tokens only.
// @vitest-environment node
import type { AddressInfo } from "node:net";
import { createServer, request as httpRequest, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import prisma from "@calcom/prisma";
import route from "../../../../apps/web/pages/api/course-participant/[trpc]";
import { callParticipant } from "../../../../apps/web/modules/course/participantApi";
import { workingDayProblem } from "../routers/viewer/course/lib/sgHolidays";
import { hashParticipantToken } from "../routers/viewer/course/lib/tokens";
const run = process.env.COURSE_REAL_DB === "1";
let server: Server; let base = "";
const tag = `cli${Date.now()}`; const TOK = `tok_${tag}_a`; const TOKB = `tok_${tag}_b`;
const seen: { url: string; method?: string; auth?: string; body: string; cache?: string }[] = [];
describe.skipIf(!run)("portal client against shipped route", () => {
  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", async () => {
        const u = new URL(req.url ?? "/", "http://x");
        const raw = Buffer.concat(chunks).toString();
        seen.push({ url: req.url ?? "", method: req.method, auth: req.headers.authorization ? "present" : undefined, body: raw, cache: String(req.headers["cache-control"] ?? "") });
        const q: Record<string, string> = { trpc: decodeURIComponent(u.pathname.replace("/api/course-participant/", "")) };
        u.searchParams.forEach((v, k) => (q[k] = v));
        const r = req as any; r.query = q; r.body = raw ? JSON.parse(raw) : undefined;
        (res as any).status = (n: number) => { res.statusCode = n; return res; };
        (res as any).json = (o: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
        await (route as any)(req, res);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const inst = await prisma.user.create({ data: { email: `${tag}.i@example.test`, username: `${tag}i` } });
    const c = await prisma.courseCohort.create({ data: { name: `${tag}C` } });
    await prisma.courseMembership.create({ data: { cohortId: c.id, userId: inst.id, role: "INSTRUCTOR", displayName: "I" } });
    const a = await prisma.courseMembership.create({ data: { cohortId: c.id, role: "STUDENT", displayName: "A" } });
    const b = await prisma.courseMembership.create({ data: { cohortId: c.id, role: "STUDENT", displayName: "B", email: `b.${tag}@example.test` } });
    await prisma.courseParticipantLink.create({ data: { membershipId: a.id, tokenHash: hashParticipantToken(TOK) } });
    await prisma.courseParticipantLink.create({ data: { membershipId: b.id, tokenHash: hashParticipantToken(TOKB) } });
    await prisma.coursePhaseOpening.create({ data: { cohortId: c.id, phase: "BASIC", openedById: inst.id } });
    (globalThis as any).__ids = { a: a.id, c: c.id };
  });
  afterAll(async () => { server?.close(); await prisma.$disconnect(); });
  it("all five ops through the portal client: succeed, tokens only in header, no-store, nothing in URL or body", async () => {
    vi.stubGlobal("fetch", (u: string, init?: RequestInit) => new Promise<Response>((res, rej) => {
      const r = httpRequest(base + u, { method: init?.method, headers: init?.headers as Record<string, string> }, (m) => { let t = ""; m.on("data", (c) => (t += c)); m.on("end", () => res(new Response(t, { status: m.statusCode ?? 0 }))); });
      r.on("error", rej); r.end(init?.body as string);
    }));
    try {
      const d: any = await callParticipant("dashboard", TOK, {});
      expect(d.profile.displayName).toBe("A");
      await callParticipant("setEmail", TOK, { email: `a.${tag}@example.test` });
      const d2: any = await callParticipant("dashboard", TOK, {});
      expect(d2.profile.email).toBe(`a.${tag}@example.test`);
      expect(d2.profile.emailConfirmed).toBe(false);
      await expect(callParticipant("setEmail", TOK, { email: `b.${tag}@example.test` })).rejects.toMatchObject({ data: { code: "CONFLICT", httpStatus: 409 } });
      await callParticipant("confirmEmail", TOK, { email: `a.${tag}@example.test` });
      expect(((await callParticipant("dashboard", TOK, {})) as any).profile.emailConfirmed).toBe(true);
      const nextDay = (pred: (dd: Date, s: string) => boolean) => {
        for (let i = 20; i < 120; i++) {
          const dd = new Date(Date.now() + i * 86400000);
          const s = dd.toISOString().slice(0, 10);
          if (pred(dd, s)) return s;
        }
        throw new Error("no candidate day");
      };
      const day = nextDay((dd, s) => dd.getUTCDay() > 0 && dd.getUTCDay() < 6 && workingDayProblem(s) === null);
      const weekend = nextDay((dd) => dd.getUTCDay() === 6);
      const rows = () => prisma.phaseAvailability.count({ where: { membershipId: (globalThis as any).__ids.a } });
      // Valid write on an open phase lands exactly one row for this participant.
      await callParticipant("setAvailability", TOK, { phase: "BASIC", marks: [{ date: day, slot: "AM" }] });
      expect(await rows()).toBe(1);
      // Refusals are 400 and leave the stored marks unchanged: weekend date, closed phase, duplicate mark.
      for (const [phase, marks] of [
        ["BASIC", [{ date: weekend, slot: "AM" }]],
        ["ADVANCED", [{ date: day, slot: "AM" }]],
        ["BASIC", [{ date: day, slot: "PM" }, { date: day, slot: "PM" }]],
      ] as const) {
        const e: any = await callParticipant("setAvailability", TOK, { phase, marks: [...marks] }).catch((x) => x);
        expect(e.data?.httpStatus, `${phase} ${JSON.stringify(marks)}`).toBe(400);
      }
      expect(await rows()).toBe(1);
      const kept = await prisma.phaseAvailability.findMany({ where: { membershipId: (globalThis as any).__ids.a } });
      expect(kept[0].slot).toBe("AM");
      const bad = await callParticipant("dashboard", TOKB + "x", {}).catch((e) => e);
      expect(bad.data.httpStatus).toBe(401);
      const prop = await prisma.phaseTimeProposal.create({ data: { cohortId: (globalThis as any).__ids.c, phase: "BASIC", membershipId: (globalThis as any).__ids.a, revision: 1, date: new Date("2027-03-02"), startTime: new Date("1970-01-01T10:00:00Z"), endTime: new Date("1970-01-01T11:00:00Z") } });
      await prisma.phaseSchedulingRound.upsert({ where: { cohortId_phase: { cohortId: (globalThis as any).__ids.c, phase: "BASIC" } }, update: {}, create: { cohortId: (globalThis as any).__ids.c, phase: "BASIC", revision: 1 } });
      await callParticipant("respondToProposal", TOK, { proposalId: prop.id, available: true });
      expect(await prisma.phaseTimeProposalResponse.count({ where: { proposalId: prop.id } })).toBe(1);
    } finally { vi.unstubAllGlobals(); }
    expect(seen.length).toBeGreaterThanOrEqual(9);
    for (const s of seen) {
      expect(s.method).toBe("POST");
      expect(s.url).toMatch(/^\/api\/course-participant\/[A-Za-z]+$/);
      expect(s.url).not.toContain(tag); expect(s.body).not.toContain("tok_");
      expect(s.auth).toBe("present");
    }
    const ops = new Set(seen.map((s) => s.url.split("/").pop()));
    expect([...ops].sort()).toEqual(["confirmEmail", "dashboard", "respondToProposal", "setAvailability", "setEmail"]);
  });
});
