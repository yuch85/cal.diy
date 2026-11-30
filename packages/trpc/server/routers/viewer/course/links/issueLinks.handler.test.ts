import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn(), findMany: vi.fn() },
  courseParticipantLink: { updateMany: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => Promise.all(ops)),
};
vi.mock("@calcom/prisma", () => ({ prisma: prismaMock, default: prismaMock }));

const ctx = { user: { id: 7 } };
const instructor = { id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" };
const student = (links: unknown[]) => ({ id: 55, cohortId: 1, role: "STUDENT", displayName: "Alice", participantLinks: links });

describe("issueLinks for one participant", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("issues a new link when none is active, creating only a hash", async () => {
    const { issueLinksHandler } = await import("./issueLinks.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValueOnce(instructor).mockResolvedValueOnce(student([]));
    const r = await issueLinksHandler({ ctx, input: { cohortId: 1, membershipId: 55 } });
    expect(r.issued).toHaveLength(1);
    expect(r.issued[0].membershipId).toBe(55);
    const data = prismaMock.courseParticipantLink.create.mock.calls[0][0].data;
    expect(data.membershipId).toBe(55);
    expect(data.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.tokenHash).not.toBe(r.issued[0].token);
    expect(prismaMock.courseParticipantLink.updateMany).toHaveBeenCalled(); // revoke of any stale active link
  });

  it("without replace, an active link is kept and nothing is created", async () => {
    const { issueLinksHandler } = await import("./issueLinks.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValueOnce(instructor).mockResolvedValueOnce(student([{ id: 9 }]));
    const r = await issueLinksHandler({ ctx, input: { cohortId: 1, membershipId: 55 } });
    expect(r.issued).toEqual([]);
    expect(r.alreadyActive).toHaveLength(1);
    expect(prismaMock.courseParticipantLink.create).not.toHaveBeenCalled();
    expect(prismaMock.courseParticipantLink.updateMany).not.toHaveBeenCalled();
  });

  it("replace revokes the active links and issues one new link in one transaction", async () => {
    const { issueLinksHandler } = await import("./issueLinks.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValueOnce(instructor).mockResolvedValueOnce(student([{ id: 9 }]));
    const r = await issueLinksHandler({ ctx, input: { cohortId: 1, membershipId: 55, replace: true } });
    expect(r.issued).toHaveLength(1);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.courseParticipantLink.updateMany.mock.calls[0][0].where).toEqual({ membershipId: 55, revokedAt: null });
  });

  it("refuses an instructor membership, and a membership outside the cohort", async () => {
    const { issueLinksHandler } = await import("./issueLinks.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValueOnce(instructor).mockResolvedValueOnce({ ...student([]), role: "INSTRUCTOR" });
    await expect(issueLinksHandler({ ctx, input: { cohortId: 1, membershipId: 1 } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    prismaMock.courseMembership.findFirst.mockResolvedValueOnce(instructor).mockResolvedValueOnce(null);
    await expect(issueLinksHandler({ ctx, input: { cohortId: 1, membershipId: 999 } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(prismaMock.courseParticipantLink.create).not.toHaveBeenCalled();
  });

  it("a non-instructor caller is refused before anything is read or written", async () => {
    const { issueLinksHandler } = await import("./issueLinks.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValueOnce({ ...instructor, role: "STUDENT" });
    await expect(issueLinksHandler({ ctx, input: { cohortId: 1, membershipId: 55 } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(prismaMock.courseParticipantLink.create).not.toHaveBeenCalled();
  });
});
