"use client";

import { useEffect, useMemo, useState } from "react";

import { useParticipantApi } from "./participantApi";
import styles from "./course-ink.module.css";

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

  const [marks, setMarks] = useState<Record<Phase, Set<string>>>({ BASIC: new Set(), ADVANCED: new Set() });
  const [saved, setSaved] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  const [emailMsg, setEmailMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!dashboard.data) return;
    setMarks({
      BASIC: new Set(dashboard.data.marking.myMarks.BASIC.map(markKey)),
      ADVANCED: new Set(dashboard.data.marking.myMarks.ADVANCED.map(markKey)),
    });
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

  const toggle = (phase: Phase, m: Mark) => {
    const key = markKey(m);
    setMarks((prev) => {
      const next = new Set(prev[phase]);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return { ...prev, [phase]: next };
    });
    setSaved(null);
  };

  const save = async (phase: Phase) => {
    const list: Mark[] = Array.from(marks[phase]).map((k) => {
      const [date, slot] = k.split("#");
      return { date, slot: slot as Slot };
    });
    await setAvailability.mutateAsync({ phase, marks: list });
    setSaved(phase);
    await dashboard.refetch();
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
            {d.profile.email && d.profile.emailConfirmed && <span className={styles.tag}>Email confirmed</span>}
          </div>
          {emailMsg && <p className={styles.muted}>{emailMsg}</p>}
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Your sessions</h2>
          <hr className={styles.hairline} />
          {d.scheduled.length === 0 && <p className={styles.muted}>No sessions scheduled yet.</p>}
          {d.scheduled.length > 0 && (
            <p className={styles.muted}>
              <a href={`/course/join/${encodeURIComponent(token)}/calendar.ics`} download="course-calendar.ics">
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
                {l.state === "CANCELLED" && <span className={`${styles.tag} ${styles.tagCancelled}`}>Cancelled</span>}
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

        {openPhases.map((phase) => (
          <section className={styles.section} key={phase}>
            <h2 className={styles.sectionTitle}>{PHASE_LABEL[phase]} - your availability</h2>
            <hr className={styles.hairline} />
            {d.marking.provisional[phase] && (
              <p className={styles.muted}>Provisional date window - your instructor has not set the offered dates yet.</p>
            )}
            {d.marking.provisional[phase] && d.marking.holidayListEndsAt && (
              <div className={styles.notice} role="note">
                Dates after {d.marking.holidayListEndsAt} are not shown. The Singapore public-holiday list ends then, so
                later dates cannot be checked yet. Your instructor will add them once it is updated.
              </div>
            )}
            <div className={styles.grid}>
              <div className={`${styles.cell} ${styles.head}`}>Date</div>
              <div className={`${styles.cell} ${styles.head}`}>Morning {SLOT_LABEL.AM}</div>
              <div className={`${styles.cell} ${styles.head}`}>Afternoon {SLOT_LABEL.PM}</div>
              {d.marking.datesByPhase[phase].length === 0 && (
                <p className={styles.muted}>
                  {d.marking.provisional[phase] && d.marking.holidayListEndsAt
                    ? `No dates to show up to ${d.marking.holidayListEndsAt} - your instructor will add later ones.`
                    : "No dates offered for this phase yet - your instructor will add them."}
                </p>
              )}
              {d.marking.datesByPhase[phase].map((date) => (
                <FragmentRow
                  key={date}
                  date={date}
                  marks={marks[phase]}
                  onToggle={(slot) => toggle(phase, { date, slot })}
                />
              ))}
            </div>
            <div className={styles.actions}>
              <button
                className={styles.primary}
                disabled={setAvailability.isPending || d.marking.datesByPhase[phase].length === 0}
                onClick={() => save(phase)}>
                Save availability
              </button>
              {saved === phase && <span className={styles.muted}>Saved.</span>}
              {setAvailability.error && <span className={styles.muted}>Could not save - try again.</span>}
            </div>
          </section>
        ))}

        <div className={styles.folio}>
          <span>Angel Academy</span>
          <span>{d.cohortName}</span>
        </div>
      </div>
    </div>
  );
}

function FragmentRow({
  date,
  marks,
  onToggle,
}: {
  date: string;
  marks: Set<string>;
  onToggle: (slot: Slot) => void;
}) {
  const day = new Date(`${date}T00:00:00Z`);
  const label = day.toLocaleDateString("en-SG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <>
      <div className={styles.cell}>{label}</div>
      {(["AM", "PM"] as const).map((slot) => {
        const on = marks.has(`${date}#${slot}`);
        return (
          <button
            key={slot}
            className={`${styles.slot} ${on ? styles.slotOn : ""}`}
            aria-pressed={on}
            onClick={() => onToggle(slot)}>
            {on ? "Available" : "-"}
          </button>
        );
      })}
    </>
  );
}
