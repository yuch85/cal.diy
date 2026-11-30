import { describe, expect, it } from "vitest";

import { guardLessonDelete } from "./deleteLesson.handler";
import { ZDeleteLessonInputSchema } from "./deleteLesson.schema";

describe("guardLessonDelete", () => {
  it("allows deleting an unscheduled or cancelled item", () => {
    expect(guardLessonDelete(null).ok).toBe(true);
    expect(guardLessonDelete("CANCELLED").ok).toBe(true);
  });
  it("refuses a scheduled item: cancel first, never a silent vanish", () => {
    expect(guardLessonDelete("SCHEDULED")).toMatchObject({ ok: false, code: "CONFLICT" });
  });
  it("refuses a held item until the history policy is decided (D2)", () => {
    expect(guardLessonDelete("HELD")).toMatchObject({ ok: false, code: "BAD_REQUEST" });
  });
});

describe("ZDeleteLessonInputSchema", () => {
  it("takes a lesson id", () => {
    expect(ZDeleteLessonInputSchema.safeParse({ lessonId: 3 }).success).toBe(true);
    expect(ZDeleteLessonInputSchema.safeParse({}).success).toBe(false);
  });
});
