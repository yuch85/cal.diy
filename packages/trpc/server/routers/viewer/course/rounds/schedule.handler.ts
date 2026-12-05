import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import type { BusyInterval, CourseDb, LessonSlotAssignment } from "../lib/assignSlots";
import {
  assignmentOrderKey,
  computeCommonPool,
  computePhaseAssignment,
  hashProposal,
  intervalsOverlap,
  SLOT_MINUTES,
  itemInterval,
} from "../lib/assignSlots";
import { getOrCreateRound, requireInstructor } from "../lib/auth";
import { instantOrderKey, nowInCohort } from "../lib/cohortTime";
import { getInstructorCalendarBusy } from "../lib/instructorCalendarBusy";
import { mapSerializationConflict } from "../lib/txErrors";
import { planConfirmSummaryNotices, readCourseFinalSummary, writeOutbox } from "../lib/outbox";
import { dateToDbDate } from "../lib/setPhaseAvailabilityForMembership";
import type { TConfirmScheduleInputSchema, TProposeScheduleInputSchema } from "./rounds.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

function minToDbTime(min: number): Date {
  return new Date(Date.UTC(1970, 0, 1, Math.floor(min / 60), min % 60));
}

// Split a phase's lessons into history and remaining by the EXPLICIT
// instructor-controlled assignment status (lessons.setAssignmentStatus),
// never by elapsed date: a session earlier today is not proven
// delivered, and a past cancelled/postponed session is not silently
// frozen. HELD (delivered) and CANCELLED assignments survive every
// re-flow; SCHEDULED ones (wherever their date) are re-flowed. A
// mis-marked lesson is corrected by setting the status back.
async function splitHeldLessons(cohortId: number, phase: "BASIC" | "ADVANCED", db: CourseDb & Pick<typeof prisma, "courseCohort">) {
  const now = await nowInCohort(cohortId, db);
  const lessons = await db.courseLesson.findMany({
    where: { cohortId, phase },
    include: { assignment: true, requiredAttendees: { select: { membershipId: true } } },
    orderBy: [{ sequence: "asc" }, { position: "asc" }, { id: "asc" }],
  });
  type WithAssignment = (typeof lessons)[number] & { assignment: NonNullable<(typeof lessons)[number]["assignment"]> };
  const hasAssignment = (l: (typeof lessons)[number]): l is WithAssignment => l.assignment !== null;
  // History = HELD + CANCELLED rows: both survive every re-flow. But
  // only actually-DELIVERED (HELD) sessions pin the chronological floor
  // and occupy real time (review finding, 29 Nov 2026): a cancelled
  // occurrence implies no completed teaching and frees its slot.
  const history = lessons.filter(hasAssignment).filter((l) => l.assignment.status !== "SCHEDULED");
  const held = history.filter((l) => l.assignment.status === "HELD");
  const remaining = lessons.filter((l) => !hasAssignment(l) || l.assignment.status === "SCHEDULED");
  let lastHeldOrder = "";
  for (const l of held) {
    const k = assignmentOrderKey(l.assignment.date, l.assignment.startTime);
    if (k > lastHeldOrder) lastHeldOrder = k;
  }
  // Never schedule at a start instant that is already past, and always
  // continue after the last history entry; both are pure ordering
  // floors, not held inference.
  const floor = instantOrderKey(now.date, now.minutes);
  const minOrder = lastHeldOrder > floor ? lastHeldOrder : floor;
  // Only actually-delivered (HELD) sessions occupy real time; a
  // cancelled session's slot is free to reuse.
  const busy: BusyInterval[] = held.map((l) => ({
    date: l.assignment.date.toISOString().slice(0, 10),
    startMin: l.assignment.startTime.getUTCHours() * 60 + l.assignment.startTime.getUTCMinutes(),
    endMin: l.assignment.endTime.getUTCHours() * 60 + l.assignment.endTime.getUTCMinutes(),
  }));
  return { lessons, history, held, remaining, lastHeldOrder, minOrder, busy };
}

// The app's default proposal: X common slots on separate days, in
// teaching order, satisfying required-observer constraints. The admin
// reviews this before anything is confirmed.
export const proposeScheduleHandler = async ({ ctx, input }: Ctx & { input: TProposeScheduleInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const { remaining, minOrder, busy } = await splitHeldLessons(input.cohortId, input.phase, prisma);
  // Instructor's connected-calendar busy times bound the solver too
  // (PRD req 13/44: calendar conflicts are flagged and those slots are
  // not offered). The pool bounds the freebusy query range; the solver
  // recomputes the same pool inside computePhaseAssignment.
  const pool = await computeCommonPool(input.cohortId, input.phase, prisma);
  const calendarBusy = await getInstructorCalendarBusy(
    input.cohortId,
    ctx.user.id,
    pool.map((e) => e.date)
  );
  const assignment = await computePhaseAssignment(input.cohortId, input.phase, {
    lessonsToAssign: remaining.map((l) => l.id),
    minOrder,
    busy: [...busy, ...calendarBusy],
  });
  const round = await getOrCreateRound(input.cohortId, input.phase);
  if (!assignment) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "No complete assignment: not enough common dates for every remaining session at the current responses",
    });
  }
  // Legal transitions only: COLLECTING -> COMMON_FOUND (re-proposing an
  // already-COMMON_FOUND round is a no-op refresh). A CONFIRMED round
  // must go through a reschedule request first; a CANCELLED round is
  // terminal.
  if (round.state === "CONFIRMED" || round.state === "CANCELLED") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Cannot propose while the round is ${round.state}`,
    });
  }
  // Compare-and-swap on (id, revision): a concurrent reschedule or
  // confirm between the solver read and this write aborts the proposal
  // instead of clobbering it.
  const cas = await prisma.phaseSchedulingRound.updateMany({
    where: { id: round.id, revision: round.revision, state: { in: ["COLLECTING", "COMMON_FOUND"] } },
    data: { state: "COMMON_FOUND" },
  });
  if (cas.count === 0) {
    throw new TRPCError({ code: "CONFLICT", message: "The round changed while proposing; retry" });
  }
  return { revision: round.revision, proposal: assignment, proposalHash: hashProposal(assignment) };
};

// Admin confirmation writes the assignments. Default: confirm the
// solver's separate-days proposal. Override: an explicit slot list for
// the REMAINING lessons (history is never touched), validated against
// the common pool, per-lesson required observers, chronological
// teaching order after the last history entry, and real end-time
// overlap against held sessions and each other; two sessions on one
// date require allowSameDay: true (explicit, never inferred - YC 29 Nov
// 2026). ALL validation reads run inside the serializable transaction,
// so the checked snapshot is the committed snapshot.
export const confirmScheduleHandler = async ({ ctx, input }: Ctx & { input: TConfirmScheduleInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);

  // Connected-calendar busy times are fetched BEFORE the serializable
  // transaction: an external API call must never sit inside it. The
  // query range covers every candidate date - the common pool plus any
  // explicit override slot dates from the input. No connected calendar
  // or a fetch failure degrades to an empty list (graceful no-op).
  const preReadPool = await computeCommonPool(input.cohortId, input.phase, prisma);
  const calendarBusy = await getInstructorCalendarBusy(
    input.cohortId,
    ctx.user.id,
    [...preReadPool.map((e) => e.date), ...(input.slots ?? []).map((s) => s.date)]
  );

  // Serializable: validation reads and the write see one consistent
  // snapshot; the CAS on (id, revision, state) aborts if a reschedule or
  // another confirm landed instead of clobbering the newer round state,
  // and a confirm can never follow a confirm (must reschedule first).
  const assignment = await mapSerializationConflict(() =>
    prisma.$transaction(
    async (tx) => {
      const db = tx as unknown as CourseDb & Pick<typeof prisma, "courseCohort">;
      const round = await getOrCreateRound(input.cohortId, input.phase, db);
      const { remaining, history, minOrder, busy } = await splitHeldLessons(input.cohortId, input.phase, db);
      const checkBusy = (a: { date: string; startMin: number; endMin: number }, label: string) => {
        const hit = busy.find((b) => b.date === a.date && intervalsOverlap(a, b));
        if (hit) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `${label}: overlaps a held session on ${a.date} (${hit.startMin}-${hit.endMin})`,
          });
        }
        // A slot overlapping the instructor's connected calendar is not
        // confirmable, even as an explicit override - it would
        // double-book the instructor.
        const calendarHit = calendarBusy.find((b) => b.date === a.date && intervalsOverlap(a, b));
        if (calendarHit) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `${label}: overlaps a busy event on the instructor's connected calendar on ${a.date} (${calendarHit.startMin}-${calendarHit.endMin})`,
          });
        }
      };

      let result: LessonSlotAssignment[];
      if (input.slots) {
        const remainingIds = new Set(remaining.map((l) => l.id));
        if (
          input.slots.length !== remaining.length ||
          !input.slots.every((s) => remainingIds.has(s.lessonId)) ||
          new Set(input.slots.map((s) => s.lessonId)).size !== remaining.length
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Override slots must cover every remaining lesson of the phase exactly once (held and cancelled sessions are excluded)",
          });
        }
        const pool = await computeCommonPool(input.cohortId, input.phase, db);
        const poolKeys = new Set(pool.map((e) => `${e.date}#${e.slot ?? "custom"}#${e.proposalId ?? ""}`));
        const observerIds = Array.from(new Set(remaining.flatMap((l) => l.requiredAttendees.map((r) => r.membershipId))));
        const observerRows = observerIds.length
          ? await db.phaseAvailability.findMany({
              where: {
                cohortId: input.cohortId,
                phase: input.phase,
                revision: round.revision,
                membershipId: { in: observerIds },
              },
              select: { membershipId: true, date: true, slot: true },
            })
          : [];
        const observerMarks = new Map<number, Set<string>>();
        for (const r of observerRows) {
          const key = `${r.date.toISOString().slice(0, 10)}#${r.slot}`;
          const set = observerMarks.get(r.membershipId) ?? new Set<string>();
          set.add(key);
          observerMarks.set(r.membershipId, set);
        }
        // Required-observer consent to a specific custom-time proposal
        // (an AM/PM tick never counts, and the override must not bypass
        // it - review finding, 29 Nov 2026).
        const proposalYesRows = observerIds.length
          ? await db.phaseTimeProposalResponse.findMany({
              where: {
                membershipId: { in: observerIds },
                available: true,
                proposal: { cohortId: input.cohortId, phase: input.phase, state: "ACCEPTED" },
              },
              select: { membershipId: true, proposalId: true },
            })
          : [];
        const observerProposalYes = new Map<number, Set<number>>();
        for (const r of proposalYesRows) {
          const set = observerProposalYes.get(r.membershipId) ?? new Set<number>();
          set.add(r.proposalId);
          observerProposalYes.set(r.membershipId, set);
        }
        const poolByProposal = new Map(pool.filter((e) => e.proposalId != null).map((e) => [e.proposalId!, e]));

        const byPosition = remaining.map((l) => ({ lesson: l, slot: input.slots!.find((s) => s.lessonId === l.id)! }));
        const dates = new Set<string>();
        const chosen: { date: string; startMin: number; endMin: number }[] = [];
        let prevOrder = minOrder;
        result = [];
        for (const { lesson, slot } of byPosition) {
          const label = lesson.kind === "EVENT" ? `Event (${lesson.title})` : `Lesson ${lesson.position} (${lesson.title})`;
          let minutes: { startMin: number; endMin: number };
          let proposalId: number | undefined;
          if (slot.proposalId != null) {
            const entry = poolByProposal.get(slot.proposalId);
            if (!entry || entry.date !== slot.date) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `${label}: proposal ${slot.proposalId} is not an accepted custom-time proposal of the current round on ${slot.date}`,
              });
            }
            const iv = itemInterval(lesson.length, entry);
            if (!iv) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `${label}: proposal ${slot.proposalId} is shorter than this item's ${lesson.length} minutes`,
              });
            }
            minutes = iv;
            proposalId = entry.proposalId;
          } else {
            const iv = itemInterval(lesson.length, SLOT_MINUTES[slot.slot!]);
            if (!iv) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `${label}: ${lesson.length} minutes does not fit the ${slot.slot} slot everyone marked; it needs an accepted custom-time proposal`,
              });
            }
            minutes = iv;
            if (!poolKeys.has(`${slot.date}#${slot.slot}#`)) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `${label}: ${slot.date} ${slot.slot} is not a common slot for all compulsory attendees`,
              });
            }
          }
          const orderKey = `${slot.date} ${String(minutes.startMin).padStart(4, "0")}`;
          if (orderKey <= prevOrder) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Slots must follow chronological teaching order after the last held session",
            });
          }
          prevOrder = orderKey;
          if (!input.allowSameDay && dates.has(slot.date)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Two sessions on one date require allowSameDay: true (explicit admin override)",
            });
          }
          dates.add(slot.date);
          const candidate = { date: slot.date, ...minutes };
          checkBusy(candidate, label);
          const clash = chosen.find((c) => c.date === slot.date && intervalsOverlap(c, candidate));
          if (clash) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `${label}: overlaps another override slot on ${slot.date}`,
            });
          }
          chosen.push(candidate);
          const feasible = lesson.requiredAttendees.every((r) =>
            proposalId != null
              ? observerProposalYes.get(r.membershipId)?.has(proposalId)
              : observerMarks.get(r.membershipId)?.has(`${slot.date}#${slot.slot}`)
          );
          if (!feasible) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message:
                proposalId != null
                  ? `${label}: a required observer has not confirmed proposal ${proposalId} at its exact time`
                  : `${label}: a required observer is not available at ${slot.date} ${slot.slot}`,
            });
          }
          result.push({ lessonId: lesson.id, date: slot.date, slot: slot.slot ?? null, ...minutes, proposalId });
        }
      } else {
        if (!input.proposalHash) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Confirming the computed proposal requires its proposalHash from proposeSchedule",
          });
        }
        const computed = await computePhaseAssignment(
          input.cohortId,
          input.phase,
          { lessonsToAssign: remaining.map((l) => l.id), minOrder, busy: [...busy, ...calendarBusy] },
          db
        );
        if (!computed) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "No complete assignment: not enough common dates for every remaining session at the current responses",
          });
        }
        if (hashProposal(computed) !== input.proposalHash) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "The proposed set changed since you reviewed it (responses or the instructor's connected calendar were updated); propose again and review the new set",
          });
        }
        result = computed;
        for (const a of result) checkBusy(a, `Lesson ${a.lessonId}`);
      }

      // Replace only the REMAINING lessons' assignments atomically;
      // held/cancelled sessions are history and survive the re-flow, and
      // the old confirmed set survives until this transaction commits.
      await tx.lessonAssignment.deleteMany({ where: { lessonId: { in: remaining.map((l) => l.id) } } });
      for (const a of result) {
        await tx.lessonAssignment.create({
          data: {
            lessonId: a.lessonId,
            date: dateToDbDate(a.date),
            startTime: minToDbTime(a.startMin),
            endTime: minToDbTime(a.endMin),
            assignedById: ctx.user.id,
          },
        });
      }
      const cas = await tx.phaseSchedulingRound.updateMany({
        where: { id: round.id, revision: round.revision, state: { in: ["COLLECTING", "COMMON_FOUND"] } },
        data: { state: "CONFIRMED" },
      });
      if (cas.count === 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "The round changed while confirming (a reschedule or another confirmation landed); review and retry",
        });
      }
      // Outbox (DB rows only, nothing is sent here): one consolidated
      // summary per cohort member with an email, inside the same
      // serializable transaction as the confirmation. Deduped per
      // (round, revision, recipient, kind).
      const members = await tx.courseMembership.findMany({
        where: { cohortId: input.cohortId },
        select: { id: true, email: true },
      });
      const lessonById = new Map(remaining.map((l) => [l.id, l]));
      // Read the whole cohort AFTER the new assignments (same
      // transaction): if nothing is left unscheduled this confirm is
      // the final one and its notice carries the whole-course state.
      const course = await readCourseFinalSummary(tx, input.cohortId);
      await writeOutbox(
        tx,
        planConfirmSummaryNotices(
          { cohortId: input.cohortId, roundId: round.id, revision: round.revision, phase: input.phase },
          members.map((m) => ({ membershipId: m.id, email: m.email })),
          {
            upcoming: result.map((a) => ({
              lessonId: a.lessonId,
              position: lessonById.get(a.lessonId)?.position ?? 0,
              sequence: lessonById.get(a.lessonId)?.sequence,
              kind: lessonById.get(a.lessonId)?.kind,
              title: lessonById.get(a.lessonId)?.title ?? "",
              date: a.date,
              startMin: a.startMin,
              endMin: a.endMin,
            })),
            heldCount: history.filter((l) => l.assignment.status === "HELD").length,
            cancelled: history
              .filter((l) => l.assignment.status === "CANCELLED")
              .map((l) => ({ position: l.position, sequence: l.sequence, kind: l.kind, title: l.title })),
          },
          course
        )
      );
      return result;
    },
    { isolationLevel: "Serializable" }
  ));

  const round = await getOrCreateRound(input.cohortId, input.phase);
  return { revision: round.revision, state: "CONFIRMED" as const, assignment };
};
