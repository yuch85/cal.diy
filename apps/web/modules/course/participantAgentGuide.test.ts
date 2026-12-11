import { describe, expect, it } from "vitest";

import { generateParticipantOpenApi } from "@calcom/trpc/server/agentApi/participantOpenApi";

import { participantAgentGuide } from "./participantAgentGuide";

describe("participantAgentGuide", () => {
  const g = participantAgentGuide("https://example.test");
  it("names the origin, the Bearer rule and the contract location", () => {
    expect(g).toContain("https://example.test/api/course-participant/");
    expect(g).toContain("Authorization: Bearer <token>");
    expect(g).toContain("https://example.test/course/participant-openapi.json");
  });
  it("documents exactly the operations the generated contract has", () => {
    const ops = Object.keys(generateParticipantOpenApi().paths).map((p) => p.split("/").pop() as string);
    for (const op of ops) expect(g).toContain(op);
  });
  it("states change-based saves and the slot times", () => {
    expect(g).toContain('"changes"');
    expect(g).toContain('"op": "add" | "remove"');
    expect(g).toContain("10:00-11:30");
    expect(g).toContain("15:00-16:30");
  });
  it("is token-free and says the contract carries no token", () => {
    expect(g).not.toMatch(/Bearer [A-Za-z0-9_-]{16,}/);
    const spec = JSON.stringify(generateParticipantOpenApi());
    expect(spec).not.toContain('"token":{');
  });
});
