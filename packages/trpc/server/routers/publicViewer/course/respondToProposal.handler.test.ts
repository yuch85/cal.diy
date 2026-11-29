import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseParticipantLink: { findUnique: vi.fn(), update: vi.fn() },
  phaseTimeProposal: { findUnique: vi.fn() },
  phaseTimeProposalResponse: { upsert: vi.fn() },
  phaseSchedulingRound: { findUnique: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const link = {
  id: 9,
  membershipId: 55,
  revokedAt: null,
  expiresAt: null,
  membership: { id: 55, cohortId: 1, role: "STUDENT" },
};

describe("participantRespondToProposal", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("records the response on a current proposal", async () => {
    const { participantRespondToProposalHandler } = await import("./respondToProposal.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 1,
      phase: "BASIC",
      revision: 2,
      state: "PROPOSED",
    });
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ revision: 2 });
    prismaMock.phaseTimeProposalResponse.upsert.mockResolvedValue({ id: 1 });
    const r = await participantRespondToProposalHandler({ input: { token: "tok", proposalId: 5, available: true } });
    expect(r).toEqual({ id: 1 });
  });

  it("rejects a response to a proposal from a stale revision", async () => {
    const { participantRespondToProposalHandler } = await import("./respondToProposal.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 1,
      phase: "BASIC",
      revision: 1,
      state: "PROPOSED",
    });
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ revision: 2 });
    await expect(
      participantRespondToProposalHandler({ input: { token: "tok", proposalId: 5, available: true } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseTimeProposalResponse.upsert).not.toHaveBeenCalled();
  });

  it("cross-cohort proposal is NOT_FOUND", async () => {
    const { participantRespondToProposalHandler } = await import("./respondToProposal.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 2,
      phase: "BASIC",
      revision: 1,
      state: "PROPOSED",
    });
    await expect(
      participantRespondToProposalHandler({ input: { token: "tok", proposalId: 5, available: true } })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
