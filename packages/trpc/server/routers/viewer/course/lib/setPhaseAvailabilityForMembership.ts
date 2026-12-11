import { prisma } from "@calcom/prisma";
import type { AvailabilitySlot, CoursePhase } from "@calcom/prisma/enums";
import { TRPCError } from "@trpc/server";
import { getOrCreateRound } from "./auth";
import { nowInCohort } from "./cohortTime";
import { isHolidayListCovered, isWorkingDay, workingDayProblem } from "./sgHolidays";
import { mapSerializationConflict } from "./txErrors";

export type AvailabilityMark = { date: string; slot: AvailabilitySlot };
export type AvailabilityChange = { date: string; slot: AvailabilitySlot; op: "add" | "remove" };

export function dateToDbDate(date: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

type SaveAvailabilityInput = {
  cohortId: number;
  membershipId: number;
  changes?: AvailabilityChange[];
  phase?: CoursePhase;
  marks?: AvailabilityMark[];
};

function provisionalWindow(today: string): Set<string> {
  const dates = new Set<string>();
  const start = new Date(`${today}T00:00:00Z`);
  for (let i = 0; dates.size < 30 && i < 42; i++) {
    const date = new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    if (!isHolidayListCovered(date)) break;
    if (isWorkingDay(date)) dates.add(date);
  }
  return dates;
}

/** One SERIALIZABLE core for student changes and transitional per-phase saves. */
export async function setAvailabilityForMembership({
  cohortId,
  membershipId,
  changes,
  phase,
  marks,
}: SaveAvailabilityInput) {
  const isLegacy = changes === undefined;
  const hasLegacyInput = phase !== undefined && marks !== undefined;
  if ((changes === undefined) !== hasLegacyInput) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Provide either changes or a legacy phase and marks set",
    });
  }

  return mapSerializationConflict(() =>
    prisma.$transaction(
      async (tx) => {
        const db = tx as unknown as typeof prisma;
        const now = await nowInCohort(cohortId, db);
        const [openings, offeredRows] = await Promise.all([
          db.coursePhaseOpening.findMany({ where: { cohortId }, select: { phase: true } }),
          db.phaseOfferedDate.findMany({ where: { cohortId }, select: { phase: true, date: true } }),
        ]);
        const openPhases = openings.map((row) => row.phase);
        const rounds = new Map<CoursePhase, Awaited<ReturnType<typeof getOrCreateRound>>>();
        for (const p of openPhases) rounds.set(p, await getOrCreateRound(cohortId, p, db));
        const offered = new Map<CoursePhase, Set<string>>();
        for (const row of offeredRows) {
          const dates = offered.get(row.phase) ?? new Set<string>();
          dates.add(row.date.toISOString().slice(0, 10));
          offered.set(row.phase, dates);
        }
        const windowDates = provisionalWindow(now.date);
        const universe = new Map<CoursePhase, Set<string>>();
        for (const p of ["BASIC", "ADVANCED"] as const) {
          const dates = offered.get(p);
          universe.set(p, dates?.size ? dates : windowDates);
        }
        const visibleDates = new Set(openPhases.flatMap((p) => Array.from(universe.get(p) ?? [])));
        const currentRows = openPhases.length
          ? await db.phaseAvailability.findMany({
              where: {
                cohortId,
                membershipId,
                OR: openPhases.map((p) => ({ phase: p, revision: rounds.get(p)?.revision ?? 1 })),
              },
              select: { phase: true, revision: true, date: true, slot: true },
            })
          : [];
        const currentKeys = new Set(
          currentRows.map(
            (row) => `${row.phase}#${row.revision}#${row.date.toISOString().slice(0, 10)}#${row.slot}`
          )
        );

        let normalized: AvailabilityChange[];
        let legacyPhase: CoursePhase | undefined;
        if (isLegacy) {
          if (!phase || !marks)
            throw new TRPCError({ code: "BAD_REQUEST", message: "Legacy marks are required" });
          legacyPhase = phase;
          const round = rounds.get(phase);
          const dates = universe.get(phase);
          if (!round || !dates)
            throw new TRPCError({ code: "BAD_REQUEST", message: "This phase is not open" });
          if (round.state === "CONFIRMED" || round.state === "CANCELLED") {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "This round is closed; ask the instructor to request a reschedule",
            });
          }
          const seen = new Set<string>();
          for (const mark of marks) {
            const key = `${mark.date}#${mark.slot}`;
            if (seen.has(key))
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Duplicate mark for ${mark.date} ${mark.slot}`,
              });
            seen.add(key);
          }
          const rows = currentRows.filter((row) => row.phase === phase && row.revision === round.revision);
          const existing = new Set(rows.map((row) => `${row.date.toISOString().slice(0, 10)}#${row.slot}`));
          const submitted = new Set(marks.map((mark) => `${mark.date}#${mark.slot}`));
          normalized = [
            ...marks
              .filter((mark) => !existing.has(`${mark.date}#${mark.slot}`))
              .map((mark) => ({ ...mark, op: "add" as const })),
            ...rows
              .filter((row) => {
                const date = row.date.toISOString().slice(0, 10);
                return dates.has(date) && !submitted.has(`${date}#${row.slot}`);
              })
              .map((row) => ({
                date: row.date.toISOString().slice(0, 10),
                slot: row.slot,
                op: "remove" as const,
              })),
          ];
        } else {
          normalized = changes ?? [];
        }

        const seenChanges = new Set<string>();
        for (const change of normalized) {
          const key = `${change.date}#${change.slot}`;
          if (seenChanges.has(key))
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Duplicate change for ${change.date} ${change.slot}`,
            });
          seenChanges.add(key);
          if (change.op === "add") {
            const problem = workingDayProblem(change.date);
            if (problem) throw new TRPCError({ code: "BAD_REQUEST", message: problem });
            if (change.date < now.date)
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `${change.date} is in the past (cohort timezone ${now.timezone})`,
              });
            if (legacyPhase ? !universe.get(legacyPhase)?.has(change.date) : !visibleDates.has(change.date)) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `${change.date} is outside the current availability window`,
              });
            }
          }
        }

        const additions: {
          cohortId: number;
          phase: CoursePhase;
          membershipId: number;
          revision: number;
          date: Date;
          slot: AvailabilitySlot;
        }[] = [];
        const removals = new Set<string>();
        for (const change of normalized) {
          const eligible = openPhases.filter((p) => {
            const round = rounds.get(p);
            return (
              round &&
              round.state !== "CONFIRMED" &&
              round.state !== "CANCELLED" &&
              universe.get(p)?.has(change.date)
            );
          });
          if (change.op === "add" && eligible.length === 0) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: visibleDates.has(change.date)
                ? "This round is closed; ask the instructor to request a reschedule"
                : `${change.date} is not eligible for an open phase`,
            });
          }
          const affected = legacyPhase ? eligible.filter((p) => p === legacyPhase) : eligible;
          if (change.op === "add") {
            for (const p of affected) {
              const revision = rounds.get(p)?.revision;
              if (revision === undefined) continue;
              if (!currentKeys.has(`${p}#${revision}#${change.date}#${change.slot}`)) {
                additions.push({
                  cohortId,
                  phase: p,
                  membershipId,
                  revision,
                  date: dateToDbDate(change.date),
                  slot: change.slot,
                });
              }
            }
          } else {
            const targets = legacyPhase ? [legacyPhase] : openPhases;
            let terminalMatch = false;
            let removableMatch = false;
            for (const p of targets) {
              const round = rounds.get(p);
              if (!round) continue;
              const markKey = `${p}#${round.revision}#${change.date}#${change.slot}`;
              if (!currentKeys.has(markKey)) continue;
              if (round.state === "CONFIRMED" || round.state === "CANCELLED") {
                terminalMatch = true;
                continue;
              }
              if (legacyPhase && !universe.get(legacyPhase)?.has(change.date)) continue;
              removableMatch = true;
              removals.add(markKey);
            }
            if (terminalMatch && !removableMatch) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: "This availability mark is confirmed and read-only",
              });
            }
          }
        }

        const touched = new Set<CoursePhase>(additions.map((row) => row.phase));
        removals.forEach((key) => touched.add(key.split("#")[0] as CoursePhase));
        for (const p of Array.from(touched)) {
          const round = rounds.get(p);
          if (round?.state !== "COMMON_FOUND") continue;
          const result = await db.phaseSchedulingRound.updateMany({
            where: { id: round.id, revision: round.revision, state: { in: ["COLLECTING", "COMMON_FOUND"] } },
            data: { state: "COLLECTING" },
          });
          if (result.count !== 1)
            throw new TRPCError({
              code: "CONFLICT",
              message: "The schedule changed concurrently; review and retry",
            });
        }
        if (additions.length > 0) {
          await db.phaseAvailability.createMany({ data: additions, skipDuplicates: true });
        }
        const removalKeys = Array.from(removals);
        for (const key of removalKeys) {
          const [phaseKey, revision, date, slot] = key.split("#");
          await db.phaseAvailability.deleteMany({
            where: {
              cohortId,
              membershipId,
              phase: phaseKey as CoursePhase,
              revision: Number(revision),
              date: dateToDbDate(date),
              slot: slot as AvailabilitySlot,
            },
          });
        }
        return { count: isLegacy ? (marks?.length ?? 0) : additions.length + removals.size };
      },
      { isolationLevel: "Serializable" }
    )
  );
}

export async function setPhaseAvailabilityForMembership({
  cohortId,
  phase,
  membershipId,
  revision: _revision,
  marks,
}: {
  cohortId: number;
  phase: CoursePhase;
  membershipId: number;
  revision: number;
  marks: AvailabilityMark[];
}) {
  return setAvailabilityForMembership({ cohortId, phase, membershipId, marks });
}
