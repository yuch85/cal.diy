// @vitest-environment node
// Real database, real handlers: per-participant personal link issue, replace
// and revoke. Skipped unless COURSE_REAL_DB=1 and DATABASE_URL points at a
// migrated database. Fixture data only; cleanup is scoped to this run's tag
// (its own two cohorts and user), nothing global is deleted.
import { afterAll, describe, expect, it } from "vitest";

import prisma from "@calcom/prisma";

import { participantDashboardHandler } from "../../../publicViewer/course/dashboard.handler";
import { addParticipantsHandler } from "../cohorts/addParticipants.handler";
import { createCohortHandler } from "../cohorts/createCohort.handler";
import { issueLinksHandler } from "./issueLinks.handler";
import { listLinksHandler } from "./listLinks.handler";
import { revokeLinkHandler } from "./revokeLink.handler";

const run = process.env.COURSE_REAL_DB === "1";
const tag = `pl${Date.now()}`;
const cohortIds: number[] = [];
let userId = 0;

describe.skipIf(!run)("per-participant personal link: real DB", () => {
  afterAll(async () => {
    if (cohortIds.length) await prisma.courseCohort.deleteMany({ where: { id: { in: cohortIds } } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
  });

  it("issues one link, keeps it, replaces it, revokes it, and refuses instructor and other-cohort memberships", async () => {
    const u = await prisma.user.create({ data: { email: `${tag}@example.test`, username: tag } });
    userId = u.id;
    const ctx = { user: { id: u.id, name: "Fixture Instructor", email: u.email } } as never;
    const c1 = await createCohortHandler({ ctx, input: { name: `${tag} one` } } as never);
    const c2 = await createCohortHandler({ ctx, input: { name: `${tag} two` } } as never);
    cohortIds.push(c1.id, c2.id);
    await addParticipantsHandler({
      ctx,
      input: {
        cohortId: c1.id,
        participants: [
          { displayName: "Student A", role: "STUDENT" },
          { displayName: "Student B", role: "STUDENT" },
        ],
      },
    } as never);
    await addParticipantsHandler({
      ctx,
      input: { cohortId: c2.id, participants: [{ displayName: "Other cohort student", role: "STUDENT" }] },
    } as never);
    const ms = await prisma.courseMembership.findMany({ where: { cohortId: c1.id, role: "STUDENT" }, orderBy: { id: "asc" } });
    const instructor = await prisma.courseMembership.findFirstOrThrow({ where: { cohortId: c1.id, role: "INSTRUCTOR" } });
    const other = await prisma.courseMembership.findFirstOrThrow({ where: { cohortId: c2.id, role: "STUDENT" } });
    const [a, b] = ms;

    // 1. Issue for A only: B and the instructor get nothing; the token opens A's dashboard.
    const first = await issueLinksHandler({ ctx, input: { cohortId: c1.id, membershipId: a.id } });
    expect(first.issued).toHaveLength(1);
    expect(await prisma.courseParticipantLink.count({ where: { membershipId: b.id } })).toBe(0);
    expect(await prisma.courseParticipantLink.count({ where: { membershipId: instructor.id } })).toBe(0);
    const t1 = first.issued[0].token;
    const dash1 = await participantDashboardHandler({ input: { token: t1 } } as never);
    expect(dash1.profile.role).toBe("STUDENT");
    // Only a hash is stored.
    const rows = await prisma.courseParticipantLink.findMany({ where: { membershipId: a.id } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(t1);

    // 2. Again without replace: kept, nothing new, same token still works.
    const again = await issueLinksHandler({ ctx, input: { cohortId: c1.id, membershipId: a.id } });
    expect(again.issued).toEqual([]);
    expect(again.alreadyActive).toHaveLength(1);
    expect(await prisma.courseParticipantLink.count({ where: { membershipId: a.id } })).toBe(1);
    await expect(participantDashboardHandler({ input: { token: t1 } } as never)).resolves.toBeTruthy();

    // 3. Replace: the old token stops working, the new one works, identity is the same membership.
    const rep = await issueLinksHandler({ ctx, input: { cohortId: c1.id, membershipId: a.id, replace: true } });
    const t2 = rep.issued[0].token;
    expect(t2).not.toBe(t1);
    await expect(participantDashboardHandler({ input: { token: t1 } } as never)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const dash2 = await participantDashboardHandler({ input: { token: t2 } } as never);
    expect(dash2.profile.role).toBe("STUDENT");
    const listed = (await listLinksHandler({ ctx, input: { cohortId: c1.id } })).find((m) => m.membershipId === a.id)!;
    expect(listed.links.filter((l) => l.status === "active")).toHaveLength(1);
    expect(listed.links.filter((l) => l.status === "revoked")).toHaveLength(1);

    // 4. Revoke the active link: the token stops working, the membership remains.
    const activeId = listed.links.find((l) => l.status === "active")!.linkId;
    await revokeLinkHandler({ ctx, input: { linkId: activeId } });
    await expect(participantDashboardHandler({ input: { token: t2 } } as never)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await prisma.courseMembership.count({ where: { id: a.id } })).toBe(1);

    // 5. Refusals: instructor membership, and a membership from another cohort. Nothing is written.
    const before = await prisma.courseParticipantLink.count({ where: { membershipId: { in: [instructor.id, other.id] } } });
    await expect(issueLinksHandler({ ctx, input: { cohortId: c1.id, membershipId: instructor.id } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(issueLinksHandler({ ctx, input: { cohortId: c1.id, membershipId: other.id } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await prisma.courseParticipantLink.count({ where: { membershipId: { in: [instructor.id, other.id] } } })).toBe(before);

    // 6. A user who is not an instructor of the cohort is refused.
    const stranger = await prisma.user.create({ data: { email: `x-${tag}@example.test`, username: `x-${tag}` } });
    try {
      await expect(
        issueLinksHandler({ ctx: { user: { id: stranger.id } } as never, input: { cohortId: c1.id, membershipId: b.id } })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      await prisma.user.deleteMany({ where: { id: stranger.id } });
    }
  });
});
