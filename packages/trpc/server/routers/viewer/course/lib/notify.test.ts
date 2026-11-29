import { describe, expect, it } from "vitest";

import { renderNoticeEmail } from "./notify";

const ctx = { recipientName: "Alice", cohortName: "Angel Academy Jan 2027", timezone: "Asia/Singapore", link: "https://app.example/course/join/TOKEN" };

describe("renderNoticeEmail", () => {
  it("ROUND_OPEN: repoll ask, current dates stay, one consolidated notice, link", () => {
    const m = renderNoticeEmail("ROUND_OPEN", { phase: "BASIC", repoll: true }, ctx);
    expect(m.subject).toBe("Angel Academy Jan 2027: Basic phase - new availability needed");
    expect(m.text).toContain("current confirmed dates stay in place");
    expect(m.text).toContain(ctx.link);
    expect(m.text).toContain("only notice for this change");
    expect(m.text).toContain("Asia/Singapore");
  });

  it("CONFIRM_SUMMARY: upcoming sorted, held count, cancelled named, link", () => {
    const m = renderNoticeEmail(
      "CONFIRM_SUMMARY",
      {
        phase: "ADVANCED",
        upcoming: [
          { lessonId: 12, position: 2, title: "Evals", date: "2027-02-02", startMin: 900, endMin: 990 },
          { lessonId: 11, position: 1, title: "Wire skills", date: "2027-01-26", startMin: 600, endMin: 690 },
        ],
        heldCount: 1,
        cancelled: [{ position: 3, title: "Capstone" }],
      },
      ctx
    );
    expect(m.subject).toBe("Angel Academy Jan 2027: Advanced phase dates confirmed");
    const d1 = m.text.indexOf("Day 1: Wire skills - 2027-01-26, 10:00-11:30");
    const d2 = m.text.indexOf("Day 2: Evals - 2027-02-02, 15:00-16:30");
    expect(d1).toBeGreaterThan(-1);
    expect(d2).toBeGreaterThan(d1);
    expect(m.text).toContain("1 session(s) already delivered");
    expect(m.text).toContain("No longer scheduled: Day 3 (Capstone).");
    expect(m.text).toContain(ctx.link);
  });

  it("CONFIRM_SUMMARY: omits held/cancelled lines when empty", () => {
    const m = renderNoticeEmail(
      "CONFIRM_SUMMARY",
      { phase: "BASIC", upcoming: [{ lessonId: 1, position: 1, title: "T", date: "2027-01-05", startMin: 600, endMin: 690 }], heldCount: 0, cancelled: [] },
      ctx
    );
    expect(m.text).not.toContain("already delivered");
    expect(m.text).not.toContain("No longer scheduled");
  });
});
