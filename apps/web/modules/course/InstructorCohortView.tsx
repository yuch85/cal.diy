"use client";

import { useState } from "react";

import { trpc } from "app/_trpc/trpc";

import styles from "./course-ink.module.css";

type Phase = "BASIC" | "ADVANCED";
const PHASE_LABEL: Record<Phase, string> = { BASIC: "Basic Phase", ADVANCED: "Advanced Phase" };

type ProposedSet = {
  phase: Phase;
  hash: string;
  slots: { lessonId: number; date: string; startMin: number; endMin: number }[];
};

const minToLabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

// Instructor console for one cohort (YC, 29 Nov 2026: the instructor's
// agent must be able to run the whole flow). Offered dates are the
// instructor-defined scheduling universe; propose computes the default
// separate-days set; confirm writes exactly the reviewed set
// (proposalHash). Session history is explicit: held/cancelled buttons.
export default function InstructorCohortView({ cohortId }: { cohortId: number }) {
  const dashboard = trpc.viewer.course.cohorts.myDashboard.useQuery({ cohortId });
  const setOfferedDates = trpc.viewer.course.cohorts.setOfferedDates.useMutation();
  const proposeSchedule = trpc.viewer.course.rounds.proposeSchedule.useMutation();
  const confirmSchedule = trpc.viewer.course.rounds.confirmSchedule.useMutation();
  const requestReschedule = trpc.viewer.course.rounds.requestReschedule.useMutation();
  const setAssignmentStatus = trpc.viewer.course.lessons.setAssignmentStatus.useMutation();

  const [offeredDraft, setOfferedDraft] = useState<Partial<Record<Phase, string>>>({});
  const [proposed, setProposed] = useState<ProposedSet | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (dashboard.isPending) {
    return (
      <div className={styles.shell}>
        <div className={styles.inner}>
          <hr className={styles.toprule} />
          <p className={styles.muted}>Loading cohort...</p>
        </div>
      </div>
    );
  }
  if (dashboard.error || !dashboard.data) {
    return (
      <div className={styles.shell}>
        <div className={styles.inner}>
          <hr className={styles.toprule} />
          <h1 className={styles.title}>Cohort not available</h1>
          <p className={styles.muted}>You are not a member of this cohort, or it does not exist.</p>
        </div>
      </div>
    );
  }

  const d = dashboard.data;
  const phases: Phase[] = ["BASIC", "ADVANCED"];

  const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : "Action failed");

  const saveOffered = async (phase: Phase) => {
    setMessage(null);
    const d = dashboard.data;
    const displayed =
      offeredDraft[phase] ?? (d?.marking.provisional[phase] ? "" : (d?.marking.datesByPhase[phase] ?? []).join("\n"));
    const dates = displayed
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await setOfferedDates.mutateAsync({ cohortId, phase, dates });
      setMessage(`${PHASE_LABEL[phase]}: offered dates saved (${dates.length}).`);
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const propose = async (phase: Phase) => {
    setMessage(null);
    try {
      const r = await proposeSchedule.mutateAsync({ cohortId, phase });
      setProposed({ phase, hash: r.proposalHash, slots: r.proposal });
    } catch (e) {
      fail(e);
    }
  };

  const confirm = async () => {
    if (!proposed) return;
    setMessage(null);
    try {
      await confirmSchedule.mutateAsync({ cohortId, phase: proposed.phase, proposalHash: proposed.hash });
      setProposed(null);
      setMessage("Schedule confirmed.");
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const mark = async (lessonId: number, status: "SCHEDULED" | "HELD" | "CANCELLED") => {
    setMessage(null);
    try {
      await setAssignmentStatus.mutateAsync({ lessonId, status });
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const reschedule = async (phase: Phase) => {
    setMessage(null);
    try {
      const r = await requestReschedule.mutateAsync({ cohortId, phase });
      setMessage(
        r.joinedExistingRound ? "A reschedule round is already open - your request joined it." : "Reschedule round opened; everyone is re-polled."
      );
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className={styles.shell}>
      <div className={styles.inner}>
        <div className={styles.chrome}>
          <span className={styles.kicker}>Angel Academy</span>
          <span className={styles.kicker}>Instructor console</span>
        </div>
        <hr className={styles.toprule} />
        <h1 className={styles.title}>{d.cohortName}</h1>
        <p className={styles.subtitle}>All times in {d.timezone}.</p>

        {message && <div className={styles.notice}>{message}</div>}
        {d.attention.some((a) => a.cancelledNotReplaced > 0) && (
          <div className={styles.notice}>
            A cancelled session is not yet replaced. Restore it below (back to Scheduled) and re-propose, or
            leave it deliberately dropped.
          </div>
        )}

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Sessions</h2>
          <hr className={styles.hairline} />
          {d.scheduled.length === 0 && <p className={styles.muted}>No sessions scheduled yet.</p>}
          {d.scheduled.map((l) => (
            <div className={styles.sessionRow} key={l.lessonId}>
              <span>
                {PHASE_LABEL[l.phase]} {l.position}. {l.title}
              </span>
              <span className={styles.actions}>
                <span>
                  {l.date} {l.startTime}-{l.endTime}
                </span>
                {l.state === "SCHEDULED" && (
                  <>
                    <button className={styles.ghost} onClick={() => mark(l.lessonId, "HELD")}>
                      Mark held
                    </button>
                    <button className={styles.ghost} onClick={() => mark(l.lessonId, "CANCELLED")}>
                      Cancel
                    </button>
                  </>
                )}
                {l.state === "HELD" && <span className={styles.tag}>Held</span>}
                {l.state === "CANCELLED" && (
                  <>
                    <span className={`${styles.tag} ${styles.tagCancelled}`}>Cancelled</span>
                    <button className={styles.ghost} onClick={() => mark(l.lessonId, "SCHEDULED")}>
                      Restore
                    </button>
                  </>
                )}
              </span>
            </div>
          ))}
        </section>

        {phases.map((phase) => {
          const attention = d.attention.find((a) => a.phase === phase);
          if (!attention?.open) return null;
          const offered = d.marking.datesByPhase[phase];
          return (
            <section className={styles.section} key={phase}>
              <h2 className={styles.sectionTitle}>{PHASE_LABEL[phase]}</h2>
              <hr className={styles.hairline} />

              <p className={styles.muted}>
                Offered dates (working days, one per line). Participants mark availability within these.
              </p>
              <textarea
                rows={4}
                style={{ width: "100%", font: "inherit", background: "var(--paper)", border: "1px solid rgba(10,10,11,0.4)" }}
                value={offeredDraft[phase] ?? (d.marking.provisional[phase] ? "" : offered.join("\n"))}
                placeholder="2027-01-05&#10;2027-01-06"
                onChange={(e) => setOfferedDraft((prev) => ({ ...prev, [phase]: e.target.value }))}
              />
              <div className={styles.actions}>
                <button className={styles.ghost} disabled={setOfferedDates.isPending} onClick={() => saveOffered(phase)}>
                  Save offered dates
                </button>
                <button className={styles.ghost} disabled={proposeSchedule.isPending} onClick={() => propose(phase)}>
                  Propose schedule
                </button>
                <button className={styles.ghost} disabled={requestReschedule.isPending} onClick={() => reschedule(phase)}>
                  Request reschedule (re-poll)
                </button>
              </div>

              {proposed && proposed.phase === phase && (
                <div className={styles.notice}>
                  <p className={styles.muted}>Proposed set - review before confirming. This exact set is written.</p>
                  {proposed.slots.map((s) => (
                    <div className={styles.sessionRow} key={s.lessonId}>
                      <span>Lesson {s.lessonId}</span>
                      <span>
                        {s.date} {minToLabel(s.startMin)}-{minToLabel(s.endMin)}
                      </span>
                    </div>
                  ))}
                  <div className={styles.actions}>
                    <button className={styles.primary} disabled={confirmSchedule.isPending} onClick={confirm}>
                      Confirm this exact set
                    </button>
                    <button className={styles.ghost} onClick={() => setProposed(null)}>
                      Discard
                    </button>
                  </div>
                </div>
              )}
            </section>
          );
        })}

        <div className={styles.folio}>
          <span>Angel Academy</span>
          <span>{d.cohortName}</span>
        </div>
      </div>
    </div>
  );
}
