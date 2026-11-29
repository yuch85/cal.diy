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

  it("failed send: row FAILED, minted link revoked", async () => {
    const { db, updates, linkUpdates } = dbMock([row()]);
    const r = await dispatchPendingNotices(db, { send: async () => { throw new Error("smtp down"); } }, opts);
    expect(r).toEqual({ sent: 0, failed: 1, skipped: 0 });
    expect(updates.map((u) => u.data.status)).toContain("FAILED");
    expect(linkUpdates).toHaveLength(1);
    expect(linkUpdates[0].data.revokedAt).toBeInstanceOf(Date);
  });

  it("lost claim (concurrent dispatcher): no send, no link", async () => {
    const { db, linkCreates } = dbMock([row()], { claimCount: 0 });
    const send = vi.fn();
    const r = await dispatchPendingNotices(db, { send }, opts);
    expect(r).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(linkCreates).toHaveLength(0);
  });

  it("recipient without email is SKIPPED, never sent", async () => {
    const { db, updates } = dbMock([row({ membership: { id: 9, displayName: "Bob", email: null } })]);
    const send = vi.fn();
    const r = await dispatchPendingNotices(db, { send }, opts);
    expect(r).toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(send).not.toHaveBeenCalled();
    expect(updates.map((u) => u.data.status)).toContain("SKIPPED");
  });
});
