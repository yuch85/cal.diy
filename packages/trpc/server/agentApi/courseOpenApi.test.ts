import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { generateCourseOpenApi, listCourseProcedures } from "./courseOpenApi";

const SNAPSHOT = resolve(__dirname, "../../../../docs/openapi/course-agent.json");

describe("course agent OpenAPI", () => {
  it("matches the committed snapshot (drift fails; regenerate with UPDATE_OPENAPI=1)", async () => {
    const generated = JSON.stringify(generateCourseOpenApi(), null, 2) + "\n";
    if (process.env.UPDATE_OPENAPI === "1") {
      (await import("node:fs")).writeFileSync(SNAPSHOT, generated);
    }
    expect(readFileSync(SNAPSHOT, "utf8")).toBe(generated);
  });

  it("documents every instructor procedure, including reads and the meeting-link action", () => {
    const doc = generateCourseOpenApi();
    const names = listCourseProcedures().map((p) => p.path);
    for (const n of names) expect(Object.keys(doc.paths)).toContain(`/api/course-agent/${n}`);
    expect(names).toContain("lessons.setMeetingUrls");
    expect(names).toContain("cohorts.listParticipants");
    expect(names).toContain("cohorts.myDashboard");
  });

  it("exposes no operation that sends mail or dispatches notices (no send authority by API existence)", () => {
    const bad = listCourseProcedures().filter((p) => /send|dispatch|deliver|smtp/i.test(p.path));
    expect(bad).toEqual([]);
  });
});
