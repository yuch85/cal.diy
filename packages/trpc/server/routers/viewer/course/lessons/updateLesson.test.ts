import { describe, expect, it } from "vitest";

import { restoreIntervalMatchesLength } from "./setAssignmentStatus.handler";
import { guardLessonEdit } from "./updateLesson.handler";
import { ZUpdateLessonInputSchema } from "./updateLesson.schema";

const cur = { title: "T", length: 90 };
describe("guardLessonEdit", () => {
  it("allows edits when unscheduled or cancelled", () => {
    expect(guardLessonEdit(null, { length: 120 }, cur).ok).toBe(true);
    expect(guardLessonEdit("CANCELLED", { title: "N" }, cur).ok).toBe(true);
  });
  it("refuses duration or title change on a scheduled item (re-propose first)", () => {
    expect(guardLessonEdit("SCHEDULED", { length: 120 }, cur)).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(guardLessonEdit("SCHEDULED", { title: "N" }, cur)).toMatchObject({ ok: false, code: "CONFLICT" });
  });
  it("refuses any change on a held item", () => {
    expect(guardLessonEdit("HELD", { length: 60 }, cur)).toMatchObject({ ok: false, code: "BAD_REQUEST" });
  });
  it("treats a no-op as fine in any state", () => {
    expect(guardLessonEdit("HELD", { length: 90, title: "T" }, cur).ok).toBe(true);
  });
});
describe("ZUpdateLessonInputSchema", () => {
  it("needs a change and a sane length", () => {
    expect(ZUpdateLessonInputSchema.safeParse({ lessonId: 1 }).success).toBe(false);
    expect(ZUpdateLessonInputSchema.safeParse({ lessonId: 1, length: 4 }).success).toBe(false);
    expect(ZUpdateLessonInputSchema.safeParse({ lessonId: 1, length: 45 }).success).toBe(true);
  });
});

describe("restoreIntervalMatchesLength", () => {
  const at = (h: number, m = 0) => new Date(Date.UTC(1970, 0, 1, h, m));
  it("allows restore when the stored interval still equals the length", () => {
    expect(restoreIntervalMatchesLength({ startTime: at(9), endTime: at(10, 30) }, 90)).toBe(true);
  });
  it("refuses restore after the length was edited, so the old end is not revived", () => {
    expect(restoreIntervalMatchesLength({ startTime: at(9), endTime: at(10, 30) }, 120)).toBe(false);
  });
});
