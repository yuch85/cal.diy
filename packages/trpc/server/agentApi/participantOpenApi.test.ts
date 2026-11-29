import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { buildParticipantCall, PARTICIPANT_MUTATION_OPS, PARTICIPANT_QUERY_OPS } from "./participantCall";
import { generateParticipantOpenApi, listParticipantProcedures } from "./participantOpenApi";

const SNAPSHOT = resolve(__dirname, "../../../../docs/openapi/course-participant.json");

describe("participant agent OpenAPI", () => {
  it("matches the committed snapshot (drift fails; regenerate with UPDATE_OPENAPI=1)", () => {
    const generated = JSON.stringify(generateParticipantOpenApi(), null, 2) + "\n";
    if (process.env.UPDATE_OPENAPI === "1") writeFileSync(SNAPSHOT, generated);
    expect(readFileSync(SNAPSHOT, "utf8")).toBe(generated);
  });

  it("documents every public participant procedure, and the allow-list matches the router exactly", () => {
    const names = listParticipantProcedures().map((p) => p.path).sort();
    expect(names).toEqual([...PARTICIPANT_QUERY_OPS, ...PARTICIPANT_MUTATION_OPS].sort());
    const doc = generateParticipantOpenApi();
    for (const n of names) expect(Object.keys(doc.paths)).toContain(`/api/course-participant/${n}`);
  });

  it("never puts the token in a request schema, and has no send/dispatch operation", () => {
    const text = JSON.stringify(generateParticipantOpenApi().paths);
    expect(text).not.toMatch(/"token"/);
    expect(listParticipantProcedures().filter((p) => /send|dispatch|deliver|smtp/i.test(p.path))).toEqual([]);
  });
});

describe("buildParticipantCall", () => {
  const ok = { method: "POST", authorization: "Bearer tok123", path: "setEmail", body: { json: { email: "a@b.co" } } };
  it("merges the header token into the input; token never required in the body", () => {
    expect(buildParticipantCall(ok)).toEqual({ ok: true, method: "POST", body: { json: { email: "a@b.co", token: "tok123" } } });
  });
  it("turns the dashboard query into an internal GET input without a URL token on the wire", () => {
    const r = buildParticipantCall({ method: "POST", authorization: "Bearer tok123", path: "dashboard", body: undefined });
    expect(r).toEqual({ ok: true, method: "GET", input: JSON.stringify({ json: { token: "tok123" } }) });
  });
  it("refuses GET, a missing or non-bearer credential, a body token, unknown ops and bad shapes", () => {
    expect(buildParticipantCall({ ...ok, method: "GET" })).toMatchObject({ ok: false, status: 405 });
    expect(buildParticipantCall({ ...ok, authorization: undefined })).toMatchObject({ ok: false, status: 401 });
    expect(buildParticipantCall({ ...ok, authorization: "Basic abc" })).toMatchObject({ ok: false, status: 401 });
    expect(buildParticipantCall({ ...ok, body: { json: { token: "x", email: "a@b.co" } } })).toMatchObject({ ok: false, status: 400 });
    expect(buildParticipantCall({ ...ok, path: "cohorts.myDashboard" })).toMatchObject({ ok: false, status: 404 });
    expect(buildParticipantCall({ ...ok, body: { email: "a@b.co" } })).toMatchObject({ ok: false, status: 400 });
    expect(buildParticipantCall({ ...ok, body: { json: [1] } })).toMatchObject({ ok: false, status: 400 });
  });
});
