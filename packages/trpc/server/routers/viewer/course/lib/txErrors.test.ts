import { describe, expect, it } from "vitest";

import { mapSerializationConflict } from "./txErrors";

const run = (e: unknown) =>
  mapSerializationConflict(async () => {
    throw e;
  });

describe("mapSerializationConflict", () => {
  it("maps Prisma P2034 to CONFLICT", async () => {
    await expect(run(Object.assign(new Error("x"), { code: "P2034" }))).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("maps the driver-adapter serialization failure (TransactionWriteConflict / 40001 / 40P01) to CONFLICT", async () => {
    for (const cause of [
      { kind: "TransactionWriteConflict", originalCode: "40001" },
      { originalCode: "40001" },
      { originalCode: "40P01" },
    ]) {
      await expect(run(Object.assign(new Error("TransactionWriteConflict"), { name: "DriverAdapterError", cause }))).rejects.toMatchObject({
        code: "CONFLICT",
      });
    }
  });

  it("leaves other errors untouched", async () => {
    const other = Object.assign(new Error("boom"), { code: "P2002", cause: { originalCode: "23505" } });
    await expect(run(other)).rejects.toBe(other);
  });
});
