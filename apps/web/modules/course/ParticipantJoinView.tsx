"use client";

import { useEffect, useMemo, useState } from "react";

import { useParticipantApi } from "./participantApi";
import styles from "./course-ink.module.css";
import { StudentAvailabilityGrid } from "./StudentAvailabilityGrid";

type Phase = "BASIC" | "ADVANCED";
type Slot = "AM" | "PM";
type Mark = { date: string; slot: Slot };

const SLOT_LABEL: Record<Slot, string> = { AM: "10:00 - 11:30", PM: "15:00 - 16:30" };
const PHASE_LABEL: Record<Phase, string> = { BASIC: "Basic Phase", ADVANCED: "Advanced Phase" };

const markKey = (m: Mark) => `${m.date}#${m.slot}`;

// Participant page reached through the personal course link (YC, 29 Nov
// 2026: unique URL per participant, tied to identity). Shows confirmed
// sessions with their true status, open custom-time proposals, and the
// phase-wide availability board. AM/PM marks are alternatives, never
// consent to two sessions.
export default function ParticipantJoinView({ token }: { token: string }) {
  const { dashboard, setAvailability, respondToProposal, setEmail, confirmEmail } = useParticipantApi(token);

  const [marks, setMarks] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  const [emailMsg, setEmailMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!dashboard.data) return;
    setMarks(new Set(dashboard.data.marking.myMarks.map(markKey)));
    setEmailDraft(dashboard.data.profile.email ?? "");
  }, [dashboard.data]);

  const openPhases = useMemo(
    () => (dashboard.data?.attention ?? []).filter((a) => a.open).map((a) => a.phase),
    [dashboard.data]
  );

  if (dashboard.isPending) {
    return (
      <div className={styles.shell}>
        <div className={styles.inner}>
          <hr className={styles.toprule} />
          <p className={styles.muted}>Loading your course calendar...</p>
        </div>
      </div>
    );
  }
  if (dashboard.error || !dashboard.data) {
    return (
      <div className={styles.shell}>
        <div className={styles.inner}>
          <hr className={styles.toprule} />
          <h1 className={styles.title}>This link is invalid or has expired</h1>
          <p className={styles.muted}>Ask your instructor for a fresh personal link.</p>
        </div>
      </div>
    );
  }

  const d = dashboard.data;

  const toggle = (date: string, slot: Slot) => {
    const key = `${date}#${slot}`;
    setMarks((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setSaved(false);
    setSaveError(null);
  };

  const save = async () => {
    setSaveError(null);
    const baseline = new Set(d.marking.myMarks.map(markKey));
    const changes = d.marking.eligibleDates.flatMap(({ date, editable }) => {
      if (!editable) return [];
      return (["AM", "PM"] as const).flatMap((slot) => {
        const key = `${date}#${slot}`;
        const was = baseline.has(key);
        const now = marks.has(key);
        return was === now ? [] : [{ date, slot, op: now ? ("add" as const) : ("remove" as const) }];
      });
    });
    try {
      if (changes.length) await setAvailability.mutateAsync({ changes });
      setSaved(true);
      await dashboard.refetch();
    } catch (error) {
      const code = (error as { data?: { code?: string } })?.data?.code;
      if (code === "CONFLICT") {
        setSaveError(
          "Someone changed this while you were editing. Reloaded the latest availability, please retry once."
        );
        await dashboard.refetch();
      } else if (code === "BAD_REQUEST" && /closed|terminal|round/i.test((error as Error)?.message ?? "")) {
        setSaveError(
          "This availability round is closed. Your instructor will reopen it if more changes are needed."
        );
      } else {
        setSaveError((error as Error)?.message ?? "Could not save availability. Please try again.");
      }
    }
  };

  const answerProposal = async (proposalId: number, available: boolean) => {
    await respondToProposal.mutateAsync({ proposalId, available });
    await dashboard.refetch();
  };

  const saveEmail = async () => {
    setEmailMsg(null);
    try {
      await setEmail.mutateAsync({ email: emailDraft.trim() });
      setEmailMsg("Saved. Check the address, then confirm it below.");
      await dashboard.refetch();
    } catch {
      setEmailMsg("Could not save that address - check it and try again.");
    }
  };

  const confirmMyEmail = async () => {
    setEmailMsg(null);
    const shown = dashboard.data?.profile.email;
    if (!shown) return;
    try {
      // Confirm the exact address shown next to the button; if the
      // saved address changed since this page loaded the server
      // refuses, we reload, and the participant checks the new one.
      await confirmEmail.mutateAsync({ email: shown });
      await dashboard.refetch();
    } catch (e) {
      await dashboard.refetch();
      setEmailMsg(
        (e as { data?: { code?: string } })?.data?.code === "CONFLICT"
          ? "That address just changed - check the new one and confirm it again."
          : "Could not confirm yet - try again."
      );
    }
  };

  return (
    <div className={styles.shell}>
      <div className={styles.inner}>
        <div className={styles.chrome}>
          <span className={styles.kicker}>Angel Academy</span>
          <span className={styles.kicker}>Living course calendar</span>
        </div>
        <hr className={styles.toprule} />
        <h1 className={styles.title}>{d.cohortName}</h1>
        <p className={styles.subtitle}>All times shown in {d.timezone}.</p>

        {d.attention.some((a) => a.state === "NEEDS_AVAILABILITY") && (
          <div className={styles.notice}>
            Your availability is needed: mark every date and block that could work for you. AM and PM are
            alternatives - marking both means either works, never two sessions.
          </div>
        )}
        {d.attention.some((a) => a.cancelledNotReplaced > 0) && (
          <div className={styles.notice}>
            A session was cancelled and has not been rescheduled yet. It stays visible below; your instructor
            will propose new dates.
          </div>
        )}

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Your details</h2>
          <hr className={styles.hairline} />
          <p className={styles.muted}>
            {d.profile.displayName} - course notices go to the email below once your instructor turns them on.
            Without one, your instructor reaches you directly.
          </p>
          <div className={styles.actions}>
            <input
              className={styles.input}
              type="email"
              value={emailDraft}
              placeholder="you@example.com"
              onChange={(e) => setEmailDraft(e.target.value)}
            />
            <button
              className={styles.primary}
              disabled={setEmail.isPending || emailDraft.trim() === (d.profile.email ?? "")}
              onClick={saveEmail}>
              Save email
            </button>
            {d.profile.email && !d.profile.emailConfirmed && (
              <button className={styles.ghost} disabled={confirmEmail.isPending} onClick={confirmMyEmail}>
                This address is correct
              </button>
            )}
            {d.profile.email && d.profile.emailConfirmed && (
              <span className={styles.tag}>Email confirmed</span>
            )}
          </div>
          {emailMsg && <p className={styles.muted}>{emailMsg}</p>}
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Your sessions</h2>
          <hr className={styles.hairline} />
          {d.scheduled.length === 0 && <p className={styles.muted}>No sessions scheduled yet.</p>}
          {d.scheduled.length > 0 && (
            <p className={styles.muted}>
              <a
                href={`/course/join/${encodeURIComponent(token)}/calendar.ics`}
                download="course-calendar.ics">
                Add to your calendar (.ics)
              </a>
            </p>
          )}
          {d.scheduled.map((l) => (
            <div className={styles.sessionRow} key={l.lessonId}>
              <span>
                {l.kind === "EVENT" ? l.title : `${PHASE_LABEL[l.phase]} ${l.position}. ${l.title}`}
              </span>
              <span>
                {l.date} {l.startTime}-{l.endTime}{" "}
                {l.state === "SCHEDULED" && <span className={styles.tag}>Confirmed</span>}
                {l.state === "SCHEDULED" && l.meetingUrl && (
                  <a className={styles.tag} href={l.meetingUrl} target="_blank" rel="noopener noreferrer">
                    Meeting link
                  </a>
                )}
                {l.state === "HELD" && <span className={styles.tag}>Held</span>}
                {l.state === "CANCELLED" && (
                  <span className={`${styles.tag} ${styles.tagCancelled}`}>Cancelled</span>
                )}
              </span>
            </div>
          ))}
        </section>

        {d.proposals.length > 0 && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Proposed times - your answer counts</h2>
            <hr className={styles.hairline} />
            <p className={styles.muted}>
              A custom time only happens if every compulsory attendee explicitly agrees to the exact time.
            </p>
            {d.proposals.map((p) => (
              <div className={styles.sessionRow} key={p.proposalId}>
                <span>
                  {p.date} {p.startTime}-{p.endTime} (proposed by {p.proposedByName})
                </span>
                <span className={styles.actions}>
                  {p.myResponse === null ? (
                    <>
                      <button className={styles.ghost} onClick={() => answerProposal(p.proposalId, true)}>
                        Works for me
                      </button>
                      <button className={styles.ghost} onClick={() => answerProposal(p.proposalId, false)}>
                        Cannot make it
                      </button>
                    </>
                  ) : (
                    <span className={styles.tag}>{p.myResponse ? "You said yes" : "You said no"}</span>
                  )}
                </span>
              </div>
            ))}
          </section>
        )}

        {openPhases.some((phase) => d.marking.provisional[phase] && d.marking.holidayListEndsAt) && (
          <div className={styles.notice} role="note">
            Dates after {d.marking.holidayListEndsAt} are not shown. The Singapore public-holiday list ends
            then, so later dates cannot be checked yet. Your instructor will add them once it is updated.
          </div>
        )}
        {openPhases.length > 0 && (
          <StudentAvailabilityGrid
            dates={d.marking.eligibleDates.map((day) => day.date)}
            marks={marks}
            lockedMarks={new Set(d.marking.lockedMarks)}
            lockedDates={
              new Set(d.marking.eligibleDates.filter((day) => !day.editable).map((day) => day.date))
            }
            saving={setAvailability.isPending}
            error={saveError}
            saved={saved}
            onToggle={toggle}
            onSave={save}
          />
        )}

        <div className={styles.folio}>
          <span>Angel Academy</span>
          <span>{d.cohortName}</span>
        </div>
      </div>
    </div>
  );
}
