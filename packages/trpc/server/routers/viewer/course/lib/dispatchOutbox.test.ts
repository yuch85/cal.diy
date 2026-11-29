import { afterEach, describe, expect, it, vi } from "vitest";

import { dispatchPendingNotices, type DispatchRow } from "./dispatchOutbox";

const row = (over: Partial<DispatchRow> = {}): DispatchRow => ({
  id: 1,
  cohortId: 1,
  kind: "ROUND_OPEN",
  payload: { phase: "BASIC", repoll: true },
  membership: { id: 9, displayName: "Alice", email: "alice@example.com" },
  cohort: { name: "Angel Academy", timezone: "Asia/Singapore" },
  ...over,
});

function dbMock(rows: DispatchRow[], opts: { claimCount?: number } = {}) {
  const updates: { where: unknown; data: Record<string, unknown> }[] = [];
  const linkCreates: { membershipId: number; tokenHash: string }[] = [];
  const linkUpdates: { where: unknown; data: Record<string, unknown> }[] = [];
  const db = {
    courseOutboxNotice: {
      findMany: vi.fn(async () => rows),
      updateMany: vi.fn(async () => ({ count: opts.claimCount ?? 1 })),
      update: vi.fn(async (a: { where: unknown; data: Record<string, unknown> }) => {
        updates.push(a);
        return {};
      }),
    },
    courseParticipantLink: {
      create: vi.fn(async (a: { data: { membershipId: number; tokenHash: string } }) => {
        linkCreates.push(a.data);
        return { id: 77 };
      }),
      update: vi.fn(async (a: { where: unknown; data: Record<string, unknown> }) => {
        linkUpdates.push(a);
        return {};
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  };
  return { db, updates, linkCreates, linkUpdates };
}

const opts = { webappUrl: "https://app.example" };

describe("dispatchPendingNotices", () => {
  afterEach(() => vi.clearAllMocks());

  it("claims, mints a hashed-only link, sends, marks SENT", async () => {
    const { db, updates, linkCreates } = dbMock([row()]);
    const sentMsgs: unknown[] = [];
    const r = await dispatchPendingNotices(db, { send: async (m) => void sentMsgs.push(m) }, opts);
    expect(r).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(linkCreates).toHaveLength(1);
    expect(linkCreates[0].tokenHash).toMatch(/^[0-9a-f]{64}$/); // hash only
    const msg = sentMsgs[0] as { to: string; subject: string; text: string };
    expect(msg.to).toBe("alice@example.com");
    expect(msg.text).toMatch(/https:\/\/app\.example\/course\/join\/[A-Za-z0-9_-]+/);
    expect(msg.text).not.toContain("PLACEHOLDER");
    const statuses = updates.map((u) => u.data.status);
    expect(statuses).toContain("SENT");
    expect(updates.find((u) => u.data.status === "SENT")?.data.sentAt).toBeInstanceOf(Date);
  });

  it("failed send (lost ack): row FAILED, minted link stays valid, nothing retried", async () => {
    const { db, updates, linkUpdates } = dbMock([row()]);
    const r = await dispatchPendingNotices(db, { send: async () => { throw new Error("ack lost"); } }, opts);
    expect(r).toEqual({ sent: 0, failed: 1, skipped: 0 });
    expect(updates.map((u) => u.data.status)).toContain("FAILED");
    // The transport may have accepted the message: the link inside a
    // possibly-delivered email is never revoked (review finding).
    expect(linkUpdates).toHaveLength(0);
  });

  it("lost claim (concurrent dispatcher): no send, no link", async () => {
    const { db, linkCreates } = dbMock([row()], { claimCount: 0 });
    const send = vi.fn();
    const r = await dispatchPendingNotices(db, { send }, opts);
    expect(r).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(linkCreates).toHaveLength(0);
  });

  it("recipient without email is SKIPPED via the PENDING CAS, never sent", async () => {
    const { db } = dbMock([row({ membership: { id: 9, displayName: "Bob", email: null } })]);
    const send = vi.fn();
    const r = await dispatchPendingNotices(db, { send }, opts);
    expect(r).toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(send).not.toHaveBeenCalled();
    const skipCall = db.courseOutboxNotice.updateMany.mock.calls.find(
      (c) => (c[0] as { data: { status?: string } }).data.status === "SKIPPED"
    );
    expect(skipCall).toBeDefined();
    expect((skipCall![0] as { where: { status?: string } }).where.status).toBe("PENDING");
  });

  it("claim stamps claimedAt in the same CAS", async () => {
    const { db } = dbMock([row()]);
    await dispatchPendingNotices(db, { send: async () => {} }, opts);
    const claim = db.courseOutboxNotice.updateMany.mock.calls.find(
      (c) => (c[0] as { data: { status?: string } }).data.status === "SENDING"
    );
    expect((claim![0] as { data: { claimedAt?: Date } }).data.claimedAt).toBeInstanceOf(Date);
  });
});

describe("requeueStaleSending", () => {
  it("clamps the age to the MIN_STALE_SENDING_MINUTES floor", async () => {
    const { requeueStaleSending, MIN_STALE_SENDING_MINUTES } = await import("./dispatchOutbox");
    const db = { courseOutboxNotice: { findMany: vi.fn(async () => []), updateMany: vi.fn() } };
    await requeueStaleSending(db as never, { olderThanMinutes: 1, now: new Date("2027-01-10T12:00:00Z") });
    const arg = (db.courseOutboxNotice.findMany.mock.calls[0][0] as { where: { claimedAt: { lt: Date } } }).where;
    expect(arg.claimedAt.lt).toEqual(new Date(new Date("2027-01-10T12:00:00Z").getTime() - MIN_STALE_SENDING_MINUTES * 60_000));
  });

  it("sweeps stale SENDING rows to FAILED via CAS and returns them for reconciliation; never resends", async () => {
    const { requeueStaleSending } = await import("./dispatchOutbox");
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db = {
      courseOutboxNotice: {
        findMany: vi.fn(async () => [{ id: 8, membershipId: 9, participantLinkId: 77 }]),
        updateMany,
      },
    };
    const swept = await requeueStaleSending(db as never, { olderThanMinutes: 60, now: new Date("2027-01-10T12:00:00Z") });
    expect(swept).toEqual([{ id: 8, membershipId: 9, participantLinkId: 77 }]);
    const arg = updateMany.mock.calls[0][0] as { where: { status: string }; data: { status: string } };
    expect(arg.where.status).toBe("SENDING"); // CAS: only still-stuck rows
    expect(arg.data.status).toBe("FAILED"); // to reconciliation, never back to PENDING silently
    const findArg = (db.courseOutboxNotice.findMany.mock.calls[0][0] as { where: { claimedAt: { lt: Date } } }).where;
    expect(findArg.claimedAt.lt).toEqual(new Date("2027-01-10T11:00:00Z"));
  });
});

describe("requeueFailedNotices", () => {
  it("re-arms only FAILED rows via CAS, one row at a time", async () => {
    const { requeueFailedNotices } = await import("./dispatchOutbox");
    const updateMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 }); // second id not FAILED
    const db = { courseOutboxNotice: { updateMany } };
    const r = await requeueFailedNotices(db as never, [8, 9]);
    expect(r).toEqual({ requeued: 1 });
    const arg = updateMany.mock.calls[0][0] as { where: { id: number; status: string }; data: { status: string } };
    expect(arg.where).toEqual({ id: 8, status: "FAILED" });
    expect(arg.data.status).toBe("PENDING");
  });
});
