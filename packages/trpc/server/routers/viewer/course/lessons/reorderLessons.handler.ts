import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TReorderLessonsInputSchema } from "./reorderLessons.schema";

type Options = { ctx: { user: NonNullable<TrpcSessionUser> }; input: TReorderLessonsInputSchema };

export type ReorderItem = {
  id: number;
  sequence: number;
  position: number;
  status: "SCHEDULED" | "HELD" | "CANCELLED" | null;
};

export type ReorderPlan = { updates: { id: number; sequence: number; position: number }[] };

export class ReorderError extends Error {
  code: "BAD_REQUEST" | "CONFLICT";
  constructor(code: "BAD_REQUEST" | "CONFLICT", message: string) {
    super(message);
    this.code = code;
  }
}

const isAnchor = (status: ReorderItem["status"]) => status === "SCHEDULED" || status === "HELD";

/**
 * Plan a teaching-order change. Confirmed and delivered sessions are
 * anchors: they keep their exact place (and their sequence), because
 * moving them would change what a confirmed date means without a
 * re-proposal (scheduled) or rewrite history (held, open decision D2).
 * Unscheduled and cancelled items move freely in the slots between
 * anchors; only their sequence keys change, so the next proposal follows
 * the new order (assignSlots sorts by sequence) and nothing confirmed is
 * touched. Position (the displayed "<Phase> N." teaching index) is
 * renumbered to the new order, so labels never go stale; anchors keep
 * their index, so their position and label are unchanged. Returns only
 * the rows whose sequence or position actually changes.
 */
export function planReorder(current: ReorderItem[], desiredIds: number[]): ReorderPlan {
  const byId = new Map(current.map((i) => [i.id, i]));
  if (desiredIds.length !== current.length || new Set(desiredIds).size !== current.length) {
    throw new ReorderError("BAD_REQUEST", "Give every lesson and event of the phase exactly once");
  }
  for (const id of desiredIds) {
    if (!byId.has(id)) throw new ReorderError("BAD_REQUEST", "The list does not match the phase's current items");
  }
  const desired = desiredIds.map((id) => byId.get(id) as ReorderItem);
  for (let i = 0; i < current.length; i++) {
    if (isAnchor(current[i].status) && desired[i].id !== current[i].id) {
      throw new ReorderError(
        "CONFLICT",
        "A scheduled or delivered session keeps its place in the order. Cancel its date and re-propose to move it"
      );
    }
    if (current[i].status === "HELD") {
      // Nothing crosses delivered history: the items before a held session
      // stay exactly the items before it (same rule as placing new events,
      // see createLesson).
      const before = new Set(current.slice(0, i).map((c) => c.id));
      const nowBefore = desired.slice(0, i).map((c) => c.id);
      if (nowBefore.length !== before.size || nowBefore.some((id) => !before.has(id))) {
        throw new ReorderError("BAD_REQUEST", "Items cannot be moved across a session that has already been delivered");
      }
    }
  }

  // Assign sequences: anchors keep theirs; each run of movable items is
  // spread evenly between the surrounding anchor sequences (or the open
  // ends). Float64 spacing gives ample room for normal course sizes.
  const sequences = new Array<number>(desired.length);
  const setRun = (start: number, count: number, lo: number | null, hi: number | null) => {
    for (let k = 1; k <= count; k++) {
      const v =
        lo === null && hi === null
          ? start + k
          : lo === null
            ? (hi as number) > 0
              ? ((hi as number) * k) / (count + 1)
              : (hi as number) - (count - k + 1)
            : hi === null
              ? lo + k
              : lo + ((hi - lo) * k) / (count + 1);
      sequences[start + k - 1] = v;
    }
  };
  let runStart = -1;
  let runLen = 0;
  let lastAnchorSeq: number | null = null;
  for (let i = 0; i <= desired.length; i++) {
    const item = i < desired.length ? desired[i] : null;
    if (item && !isAnchor(item.status)) {
      if (runLen === 0) runStart = i;
      runLen++;
      continue;
    }
    if (runLen > 0) {
      const hi = item ? item.sequence : null;
      setRun(runStart, runLen, lastAnchorSeq, hi);
      runLen = 0;
    }
    if (item) {
      sequences[i] = item.sequence;
      lastAnchorSeq = item.sequence;
    }
  }
  for (let i = 1; i < sequences.length; i++) {
    if (!(sequences[i] > sequences[i - 1])) {
      throw new ReorderError("CONFLICT", "No room left to order the items at that spot; try a smaller move");
    }
  }
  const updates = desired
    .map((item, i) => ({ id: item.id, fromSeq: item.sequence, toSeq: sequences[i], fromPos: item.position, toPos: i + 1 }))
    .filter((u) => u.fromSeq !== u.toSeq || u.fromPos !== u.toPos)
    .map(({ id, toSeq, toPos }) => ({ id, sequence: toSeq, position: toPos }));
  return { updates };
}

export const reorderLessonsHandler = async ({ ctx, input }: Options) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  try {
    return await prisma.$transaction(
      async (tx) => {
        const items = await tx.courseLesson.findMany({
          where: { cohortId: input.cohortId, phase: input.phase },
          orderBy: [{ sequence: "asc" }, { position: "asc" }, { id: "asc" }],
          select: { id: true, sequence: true, position: true, assignment: { select: { status: true } } },
        });
        if (items.length === 0) throw new TRPCError({ code: "NOT_FOUND", message: "No items in this phase" });
        const plan = planReorder(
          items.map((i) => ({
            id: i.id,
            sequence: i.sequence,
            position: i.position,
            status: i.assignment?.status ?? null,
          })),
          input.lessonIds
        );
        // Two-phase write: (cohortId, phase, position) is unique, so
        // positions move to negative temporaries first, then to finals;
        // sequence is not unique-indexed and takes its final value at once.
        for (const u of plan.updates) {
          await tx.courseLesson.update({
            where: { id: u.id },
            data: { sequence: u.sequence, position: -u.id },
          });
        }
        for (const u of plan.updates) {
          await tx.courseLesson.update({ where: { id: u.id }, data: { position: u.position } });
        }
        return { reordered: plan.updates.length };
      },
      { isolationLevel: "Serializable" }
    );
  } catch (err) {
    if (err instanceof ReorderError) throw new TRPCError({ code: err.code, message: err.message });
    if (err instanceof TRPCError) throw err;
    const code = (err as { code?: string } | null)?.code;
    if (code === "P2034") {
      throw new TRPCError({ code: "CONFLICT", message: "Another change to the course order happened at the same time; try again" });
    }
    throw err;
  }
};
