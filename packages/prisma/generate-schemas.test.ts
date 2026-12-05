import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Every build runs this package's post-install (turbo post-install, and the
// prisma build depends on it). If it ran `prisma format`, each build would
// rewrite the tracked schema.prisma and leave a dirty tree. Formatting stays
// available as the manual `format` script.
const scripts = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")).scripts as Record<
  string,
  string
>;

describe("prisma generation scripts", () => {
  it("generate-schemas generates the client and does not format the schema", () => {
    expect(scripts["generate-schemas"]).toBe("prisma generate");
    expect(scripts["generate-schemas"]).not.toMatch(/format/);
  });

  it("post-install only runs generate-schemas", () => {
    expect(scripts["post-install"]).toBe("yarn generate-schemas");
  });

  it("keeps formatting available as a manual script", () => {
    expect(scripts.format).toBe("prisma format");
  });
});
