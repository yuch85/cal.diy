"use client";

import { trpc } from "app/_trpc/trpc";
import { useState } from "react";
import { CommonAvailabilityPanel } from "./CommonAvailabilityPanel";
import styles from "./course-ink.module.css";
import { MonthCalendar } from "./MonthCalendar";
import { describeRange, expandWorkingDays } from "./offeredRange";

type Phase = "BASIC" | "ADVANCED";
const PHASE_LABEL: Record<Phase, string> = { BASIC: "Basic Phase", ADVANCED: "Advanced Phase" };

type ProposedSet = {
  phase: Phase;
  hash: string;
  slots: { lessonId: number; date: string; startMin: number; endMin: number }[];
};

const minToLabel = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

// Instructor console for one cohort (YC, 29 Nov 2026: the instructor's
// agent must be able to run the whole flow). Offered dates are the
// instructor-defined scheduling universe; propose computes the default
// separate-days set; confirm writes exactly the reviewed set
// (proposalHash). Session history is explicit: held/cancelled buttons.
export default function InstructorCohortView({ cohortId }: { cohortId: number }) {
  const dashboard = trpc.viewer.course.cohorts.myDashboard.useQuery({ cohortId });
  const participants = trpc.viewer.course.cohorts.listParticipants.useQuery({ cohortId });
  const addParticipants = trpc.viewer.course.cohorts.addParticipants.useMutation();
  const updateParticipant = trpc.viewer.course.cohorts.updateParticipant.useMutation();
  const setMeetingUrls = trpc.viewer.course.lessons.setMeetingUrls.useMutation();
  const setOfferedDates = trpc.viewer.course.cohorts.setOfferedDates.useMutation();
  const openPhase = trpc.viewer.course.cohorts.openPhase.useMutation();
  const proposeSchedule = trpc.viewer.course.rounds.proposeSchedule.useMutation();
  const confirmSchedule = trpc.viewer.course.rounds.confirmSchedule.useMutation();
  const requestReschedule = trpc.viewer.course.rounds.requestReschedule.useMutation();
  const setAssignmentStatus = trpc.viewer.course.lessons.setAssignmentStatus.useMutation();
  const createLesson = trpc.viewer.course.lessons.create.useMutation();
  const updateLesson = trpc.viewer.course.lessons.update.useMutation();
  const deleteLesson = trpc.viewer.course.lessons.delete.useMutation();
  const reorderLessons = trpc.viewer.course.lessons.reorder.useMutation();
  const setMine = trpc.viewer.course.availability.setMine.useMutation();
  const linkList = trpc.viewer.course.links.list.useQuery({ cohortId });
  const basicPhaseOpen = dashboard.data?.attention.find((item) => item.phase === "BASIC")?.open === true;
  const advancedPhaseOpen =
    dashboard.data?.attention.find((item) => item.phase === "ADVANCED")?.open === true;
  const phaseBoardBasic = trpc.viewer.course.availability.listForPhase.useQuery(
    { cohortId, phase: "BASIC" },
    { enabled: basicPhaseOpen }
  );
  const phaseBoardAdvanced = trpc.viewer.course.availability.listForPhase.useQuery(
    { cohortId, phase: "ADVANCED" },
    { enabled: advancedPhaseOpen }
  );
  const issueLink = trpc.viewer.course.links.issue.useMutation();
  const revokeLink = trpc.viewer.course.links.revoke.useMutation();

  const [rangeDraft, setRangeDraft] = useState<Partial<Record<Phase, { start: string; end: string }>>>({});
  const [rangeNote, setRangeNote] = useState<Partial<Record<Phase, string>>>({});
  const [offeredDraft, setOfferedDraft] = useState<Partial<Record<Phase, string>>>({});
  const [proposed, setProposed] = useState<ProposedSet | null>(null);
  const [myMarkDraft, setMyMarkDraft] = useState<Partial<Record<Phase, Set<string>>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<"STUDENT" | "OBSERVER">("STUDENT");
  const [urlSel, setUrlSel] = useState<Set<number>>(new Set());
  const [urlDraft, setUrlDraft] = useState("");
  const [evPhase, setEvPhase] = useState<Phase>("ADVANCED");
  const [evTitle, setEvTitle] = useState("");
  const [evLength, setEvLength] = useState("60");
  const [evAfter, setEvAfter] = useState("");
  const [evMode, setEvMode] = useState<"EITHER" | "PHYSICAL_ONLY" | "ONLINE_ONLY">("EITHER");
  const [evAudience, setEvAudience] = useState(false);
  const [lessonEdit, setLessonEdit] = useState<{ id: number; title: string; length: string } | null>(null);
  // A freshly issued personal link is held only in this component's state
  // (never stored, never logged); navigating away or hiding it loses it.
  const [shownLink, setShownLink] = useState<{ membershipId: number; url: string } | null>(null);
  const [confirmReplace, setConfirmReplace] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ id: number; name: string; email: string } | null>(null);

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

  // Opening a phase releases every session in it for availability collection
  // as one batch. It books nothing by itself; lessons still lock individually
  // afterwards. The server mutation is idempotent, so retries are safe.
  const openPhaseFor = async (phase: Phase) => {
    setMessage(null);
    const label = PHASE_LABEL[phase];
    if (
      !window.confirm(
        `Open the ${label} now? Every session in it is released for availability collection. Nothing is booked by this.`
      )
    )
      return;
    try {
      await openPhase.mutateAsync({ cohortId, phase });
      setMessage(`${label} opened. Participants can now mark availability for it.`);
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const saveOffered = async (phase: Phase) => {
    setMessage(null);
    const d = dashboard.data;
    const displayed =
      offeredDraft[phase] ??
      (d?.marking.provisional[phase] ? "" : (d?.marking.datesByPhase[phase] ?? []).join("\n"));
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

  const fillRange = (phase: Phase) => {
    const r = rangeDraft[phase] ?? { start: "", end: "" };
    const tz = d?.timezone || "Asia/Singapore";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    const shown =
      offeredDraft[phase] ??
      (d?.marking.provisional[phase] ? "" : (d?.marking.datesByPhase[phase] ?? []).join("\n"));
    const existing = shown
      .split(/[\n,]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    const res = expandWorkingDays(r.start, r.end, today, existing);
    if (!res.error) setOfferedDraft((prev) => ({ ...prev, [phase]: res.dates.join("\n") }));
    setRangeNote((prev) => ({ ...prev, [phase]: describeRange(res) }));
  };

  const myMarksFor = (phase: Phase): Set<string> =>
    myMarkDraft[phase] ?? new Set((d?.marking.myMarks?.[phase] ?? []).map((m) => `${m.date}#${m.slot}`));

  const toggleMine = (phase: Phase, date: string, slot: "AM" | "PM") => {
    const next = new Set(myMarksFor(phase));
    const key = `${date}#${slot}`;
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setMyMarkDraft((prev) => ({ ...prev, [phase]: next }));
  };

  const saveMine = async (phase: Phase) => {
    setMessage(null);
    try {
      const marks = Array.from(myMarksFor(phase)).map((k) => {
        const [date, slot] = k.split("#");
        return { date, slot: slot as "AM" | "PM" };
      });
      await setMine.mutateAsync({ cohortId, phase, marks });
      await Promise.all([
        ...(basicPhaseOpen ? [phaseBoardBasic.refetch()] : []),
        ...(advancedPhaseOpen ? [phaseBoardAdvanced.refetch()] : []),
      ]);
      setMyMarkDraft((prev) => {
        const { [phase]: _drop, ...rest } = prev;
        return rest;
      });
      setMessage(`${PHASE_LABEL[phase]}: your availability saved (${marks.length}).`);
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const propose = async (phase: Phase) => {
    setMessage(null);
    try {
      const r = await proposeSchedule.mutateAsync({ cohortId, phase });
      if (r.proposal.length === 0) {
        setProposed(null);
        setMessage(
          `${PHASE_LABEL[phase]}: nothing to schedule. Every lesson is already scheduled, held or delivered, or cancelled and not yet restored.`
        );
        return;
      }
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

  const confirmManualDates = async (
    phase: Phase,
    slots: { lessonId: number; date: string; slot: "AM" | "PM" }[],
    allowSameDay: boolean
  ) => {
    await confirmSchedule.mutateAsync({ cohortId, phase, slots, allowSameDay });
    setMessage(`${PHASE_LABEL[phase]}: manually selected dates confirmed.`);
    try {
      await Promise.all([
        dashboard.refetch(),
        ...(basicPhaseOpen ? [phaseBoardBasic.refetch()] : []),
        ...(advancedPhaseOpen ? [phaseBoardAdvanced.refetch()] : []),
      ]);
    } catch {
      setMessage(`${PHASE_LABEL[phase]}: dates confirmed, but the view could not refresh.`);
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

  const saveLesson = async () => {
    if (!lessonEdit) return;
    setMessage(null);
    const length = Number(lessonEdit.length);
    if (!lessonEdit.title.trim()) {
      setMessage("Give the lesson a title.");
      return;
    }
    if (!Number.isInteger(length) || length < 5 || length > 1440) {
      setMessage("Length must be a whole number of minutes from 5 to 1440.");
      return;
    }
    try {
      await updateLesson.mutateAsync({ lessonId: lessonEdit.id, title: lessonEdit.title.trim(), length });
      setLessonEdit(null);
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  // Every course item, both lists, in teaching order. Scheduled and
  // delivered sessions are anchors: they cannot be crossed or moved here
  // (a scheduled session needs cancel + re-propose; a delivered one is
  // history). Everything else can move and be deleted.
  // Same tie-break as the server (sequence, position, id): an EVENT placed
  // by midpoint has sequence != position, so the orders can differ.
  const courseItems = [...(d?.scheduled ?? []), ...(d?.unscheduled ?? [])].sort(
    (a, b) =>
      a.phase.localeCompare(b.phase) ||
      a.sequence - b.sequence ||
      a.position - b.position ||
      a.lessonId - b.lessonId
  );
  const itemsByPhase = (phase: Phase) => courseItems.filter((l) => l.phase === phase);
  const isMovable = (l: (typeof courseItems)[number]) => l.state === "UNSCHEDULED" || l.state === "CANCELLED";

  const labelFor = (lessonId: number) => {
    const l = courseItems.find((x) => x.lessonId === lessonId);
    if (!l) return `Session ${lessonId}`;
    return l.kind === "EVENT" ? l.title : `${PHASE_LABEL[l.phase]} ${l.position}. ${l.title}`;
  };

  const removeItem = async (l: (typeof courseItems)[number]) => {
    setMessage(null);
    const name = l.kind === "EVENT" ? l.title : `${PHASE_LABEL[l.phase]} ${l.position}. ${l.title}`;
    if (!window.confirm(`Delete ${name}? This removes it from the course list.`)) return;
    try {
      await deleteLesson.mutateAsync({ lessonId: l.lessonId });
      setMessage(`Deleted ${name}.`);
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const moveItem = async (phase: Phase, lessonId: number, dir: -1 | 1) => {
    setMessage(null);
    const list = itemsByPhase(phase);
    const i = list.findIndex((l) => l.lessonId === lessonId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    if (!isMovable(list[i]) || !isMovable(list[j])) return;
    const ids = list.map((l) => l.lessonId);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try {
      await reorderLessons.mutateAsync({ cohortId, phase, lessonIds: ids });
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const canMove = (l: (typeof courseItems)[number]) => {
    if (!isMovable(l)) return { up: false, down: false };
    const list = itemsByPhase(l.phase);
    const i = list.findIndex((x) => x.lessonId === l.lessonId);
    return {
      up: i > 0 && isMovable(list[i - 1]),
      down: i >= 0 && i < list.length - 1 && isMovable(list[i + 1]),
    };
  };

  const addParticipant = async () => {
    setMessage(null);
    try {
      const r = await addParticipants.mutateAsync({
        cohortId,
        participants: [
          {
            displayName: newName.trim(),
            role: newRole,
            ...(newEmail.trim() ? { email: newEmail.trim() } : {}),
          },
        ],
      });
      setMessage(
        r.existing.length > 0
          ? `${newName.trim()} is already a participant - existing entry kept.`
          : `${newName.trim()} added. Use Get personal link next to their name to hand them their link.`
      );
      setNewName("");
      setNewEmail("");
      await participants.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const activeLinksFor = (membershipId: number) =>
    (linkList.data?.find((l) => l.membershipId === membershipId)?.links ?? []).filter(
      (l) => l.status === "active"
    );

  const getLink = async (membershipId: number, replace: boolean) => {
    setMessage(null);
    setConfirmReplace(null);
    try {
      const r = await issueLink.mutateAsync({
        cohortId,
        membershipId,
        ...(replace ? { replace: true } : {}),
      });
      const issued = r.issued[0];
      if (issued) {
        setShownLink({ membershipId, url: `${window.location.origin}/course/join/${issued.token}` });
        setMessage(
          "Link created. It is shown once, below. Nothing was emailed. Copy it and hand it over yourself."
        );
      } else {
        setMessage("That participant already has an active link. Use Replace link to issue a new one.");
      }
      await linkList.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const revokeActive = async (membershipId: number) => {
    setMessage(null);
    try {
      for (const l of activeLinksFor(membershipId)) await revokeLink.mutateAsync({ linkId: l.linkId });
      if (shownLink?.membershipId === membershipId) setShownLink(null);
      setMessage("Link revoked. The old link no longer opens anything.");
      await linkList.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const copyShown = async () => {
    if (!shownLink) return;
    try {
      await navigator.clipboard.writeText(shownLink.url);
      setMessage("Link copied.");
    } catch {
      setMessage("Could not copy automatically. Select the link and copy it.");
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setMessage(null);
    try {
      await updateParticipant.mutateAsync({
        cohortId,
        membershipId: editing.id,
        displayName: editing.name.trim(),
        email: editing.email.trim() ? editing.email.trim() : null,
      });
      setEditing(null);
      setMessage("Participant updated. A changed email needs the participant to confirm it on their link.");
      await participants.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const addEvent = async () => {
    setMessage(null);
    const length = Number(evLength);
    if (!evAudience || !evTitle.trim() || !Number.isInteger(length)) return;
    try {
      await createLesson.mutateAsync({
        cohortId,
        phase: evPhase,
        kind: "EVENT",
        title: evTitle.trim(),
        length,
        modePolicy: evMode,
        placeAfterLessonId: evAfter === "" ? null : Number(evAfter),
        audience: "ALL_STUDENTS_AND_INSTRUCTOR",
      });
      setMessage(`Event added to the ${PHASE_LABEL[evPhase]}: ${evTitle.trim()}.`);
      setEvTitle("");
      setEvAudience(false);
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
        r.joinedExistingRound
          ? "A reschedule round is already open - your request joined it."
          : "Reschedule round opened; everyone is re-polled."
      );
      await dashboard.refetch();
    } catch (e) {
      fail(e);
    }
  };

  const applyMeetingUrl = async (url: string | null) => {
    if (urlSel.size === 0) return;
    try {
      await setMeetingUrls.mutateAsync({ cohortId, lessonIds: Array.from(urlSel), meetingUrl: url });
      setMessage(
        url ? "Meeting link set on the selected sessions." : "Meeting link cleared on the selected sessions."
      );
      setUrlSel(new Set());
      setUrlDraft("");
      await dashboard.refetch();
    } catch (e) {
      const code = (e as { data?: { code?: string } })?.data?.code;
      setMessage(
        code === "BAD_REQUEST"
          ? "That is not a valid link - use a full http(s) address with no username or password."
          : e instanceof Error && e.message
            ? `Could not save the link: ${e.message}`
            : "Could not save the link - try again."
      );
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
                <input
                  type="checkbox"
                  aria-label={`Select ${l.title}`}
                  checked={urlSel.has(l.lessonId)}
                  onChange={(e) => {
                    const next = new Set(urlSel);
                    if (e.target.checked) next.add(l.lessonId);
                    else next.delete(l.lessonId);
                    setUrlSel(next);
                  }}
                />{" "}
                {l.kind === "EVENT" ? l.title : `${PHASE_LABEL[l.phase]} ${l.position}. ${l.title}`}
                {l.meetingUrl && (
                  <>
                    {" "}
                    <a className={styles.tag} href={l.meetingUrl} target="_blank" rel="noopener noreferrer">
                      Meeting link
                    </a>
                  </>
                )}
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
          {d.scheduled.length > 0 && (
            <div className={styles.linkRow}>
              <input
                className={styles.linkInput}
                type="url"
                placeholder="https://meeting link for the ticked sessions"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
              />
              <>
                <button
                  className={styles.primary}
                  disabled={setMeetingUrls.isPending || urlSel.size === 0 || urlDraft.trim().length === 0}
                  onClick={() => applyMeetingUrl(urlDraft.trim())}>
                  Set link
                </button>
                <button
                  className={styles.ghost}
                  disabled={setMeetingUrls.isPending || urlSel.size === 0}
                  onClick={() => applyMeetingUrl(null)}>
                  Clear link
                </button>
              </>
            </div>
          )}
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Course lessons</h2>
          <hr className={styles.hairline} />
          <p className={styles.muted}>
            Every lesson and event in teaching order, with its length. The scheduler uses this list to work
            out how many sessions are needed and how long each one is. Use Up and Down to change the teaching
            order of items that are not scheduled or held, and Delete to remove one. A scheduled session
            cannot be edited, moved or deleted here: cancel its date and re-propose first. A delivered session
            cannot be changed.
          </p>
          {courseItems.map((l) => (
            <div className={styles.sessionRow} key={`cl-${l.lessonId}`}>
              {lessonEdit?.id === l.lessonId ? (
                <span className={styles.actions}>
                  <input
                    className={styles.linkInput}
                    aria-label="Title"
                    value={lessonEdit.title}
                    onChange={(e) => setLessonEdit({ ...lessonEdit, title: e.target.value })}
                  />
                  <input
                    className={styles.linkInput}
                    aria-label="Length in minutes"
                    inputMode="numeric"
                    value={lessonEdit.length}
                    onChange={(e) => setLessonEdit({ ...lessonEdit, length: e.target.value })}
                  />
                  <button className={styles.primary} disabled={updateLesson.isPending} onClick={saveLesson}>
                    Save
                  </button>
                  <button className={styles.ghost} onClick={() => setLessonEdit(null)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <>
                  <span>
                    {l.kind === "EVENT" ? l.title : `${PHASE_LABEL[l.phase]} ${l.position}. ${l.title}`}
                    {" - "}
                    {l.length} min
                  </span>
                  <span className={styles.actions}>
                    <span className={styles.tag}>
                      {l.state === "UNSCHEDULED"
                        ? "Not scheduled"
                        : l.state === "SCHEDULED"
                          ? "Scheduled"
                          : l.state === "HELD"
                            ? "Held"
                            : "Cancelled"}
                    </span>
                    {(l.state === "UNSCHEDULED" || l.state === "CANCELLED") && (
                      <>
                        <button
                          className={styles.ghost}
                          onClick={() =>
                            setLessonEdit({ id: l.lessonId, title: l.title, length: String(l.length) })
                          }>
                          Edit
                        </button>
                        <button
                          className={styles.ghost}
                          aria-label={`Move ${l.title} earlier`}
                          disabled={reorderLessons.isPending || !canMove(l).up}
                          onClick={() => moveItem(l.phase, l.lessonId, -1)}>
                          Up
                        </button>
                        <button
                          className={styles.ghost}
                          aria-label={`Move ${l.title} later`}
                          disabled={reorderLessons.isPending || !canMove(l).down}
                          onClick={() => moveItem(l.phase, l.lessonId, 1)}>
                          Down
                        </button>
                        <button
                          className={styles.ghost}
                          disabled={deleteLesson.isPending}
                          onClick={() => removeItem(l)}>
                          Delete
                        </button>
                      </>
                    )}
                  </span>
                </>
              )}
            </div>
          ))}
        </section>

        {phases.map((phase) => {
          const attention = d.attention.find((a) => a.phase === phase);
          if (!attention?.open) {
            return (
              <section className={styles.section} key={phase}>
                <h2 className={styles.sectionTitle}>{PHASE_LABEL[phase]}</h2>
                <hr className={styles.hairline} />
                <p className={styles.muted}>
                  This phase is not open yet. Opening it releases every {PHASE_LABEL[phase]} session for
                  availability collection, so participants can mark their days. Opening does not book
                  anything.
                </p>
                <div className={styles.actions}>
                  <button
                    className={styles.primary}
                    disabled={openPhase.isPending}
                    onClick={() => openPhaseFor(phase)}>
                    Open {PHASE_LABEL[phase]}
                  </button>
                </div>
              </section>
            );
          }
          const offered = d.marking.datesByPhase[phase];
          return (
            <section className={styles.section} key={phase}>
              <h2 className={styles.sectionTitle}>{PHASE_LABEL[phase]}</h2>
              <hr className={styles.hairline} />

              <p className={styles.muted}>
                Offered dates (working days, one per line). Participants mark availability within these.
              </p>
              {d.marking.holidayListEndsAt && (
                <div className={styles.notice} role="note">
                  The Singapore public-holiday list ends {d.marking.holidayListEndsAt}. Dates after that
                  cannot be offered until the list is updated, and a participant's provisional window stops
                  there.
                </div>
              )}
              <div className={styles.actions} style={{ alignItems: "center" }}>
                <label className={styles.muted}>
                  From{" "}
                  <input
                    type="date"
                    aria-label={`${PHASE_LABEL[phase]} range start`}
                    value={rangeDraft[phase]?.start ?? ""}
                    onChange={(e) =>
                      setRangeDraft((prev) => ({
                        ...prev,
                        [phase]: { start: e.target.value, end: prev[phase]?.end ?? "" },
                      }))
                    }
                  />
                </label>
                <label className={styles.muted}>
                  to{" "}
                  <input
                    type="date"
                    aria-label={`${PHASE_LABEL[phase]} range end`}
                    value={rangeDraft[phase]?.end ?? ""}
                    onChange={(e) =>
                      setRangeDraft((prev) => ({
                        ...prev,
                        [phase]: { start: prev[phase]?.start ?? "", end: e.target.value },
                      }))
                    }
                  />
                </label>
                <button className={styles.ghost} onClick={() => fillRange(phase)}>
                  Add working days
                </button>
              </div>
              {rangeNote[phase] && (
                <p className={styles.muted} role="status">
                  {rangeNote[phase]}
                </p>
              )}
              <textarea
                rows={4}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  padding: "8px 12px",
                  font: "inherit",
                  background: "var(--paper)",
                  border: "1px solid rgba(10,10,11,0.4)",
                }}
                value={offeredDraft[phase] ?? (d.marking.provisional[phase] ? "" : offered.join("\n"))}
                placeholder="2027-01-05&#10;2027-01-06"
                onChange={(e) => setOfferedDraft((prev) => ({ ...prev, [phase]: e.target.value }))}
              />
              <div className={styles.actions}>
                <button
                  className={styles.ghost}
                  disabled={setOfferedDates.isPending}
                  onClick={() => saveOffered(phase)}>
                  Save offered dates
                </button>
                <button
                  className={styles.ghost}
                  disabled={proposeSchedule.isPending}
                  onClick={() => propose(phase)}>
                  Propose schedule
                </button>
                <button
                  className={styles.ghost}
                  disabled={requestReschedule.isPending}
                  onClick={() => reschedule(phase)}>
                  Request reschedule (re-poll)
                </button>
              </div>

              <h3 className={styles.sectionTitle} style={{ fontSize: "1rem", marginTop: 16 }}>
                Your availability
              </h3>
              <p className={styles.muted}>
                You are a required attendee, so a proposal only uses days you mark here too. Re-polling clears
                your marks with everyone else&apos;s.
              </p>
              {offered.length === 0 ? (
                <p className={styles.muted}>Set offered dates first.</p>
              ) : (
                <MonthCalendar
                  dates={offered}
                  marks={myMarksFor(phase)}
                  onToggle={(date, slot) => toggleMine(phase, date, slot)}
                />
              )}
              <div className={styles.actions}>
                <button
                  className={styles.ghost}
                  disabled={setMine.isPending || offered.length === 0}
                  onClick={() => saveMine(phase)}>
                  Save my availability
                </button>
              </div>

              {proposed && proposed.phase === phase && (
                <div className={styles.notice}>
                  <p className={styles.muted}>
                    Proposed set - review before confirming. This exact set is written.
                  </p>
                  {proposed.slots.map((s) => (
                    <div className={styles.sessionRow} key={s.lessonId}>
                      <span>{labelFor(s.lessonId)}</span>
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

        <CommonAvailabilityPanel
          phases={phases}
          datesByPhase={d.marking.datesByPhase}
          boards={{ BASIC: phaseBoardBasic.data, ADVANCED: phaseBoardAdvanced.data }}
          states={{ BASIC: phaseBoardBasic.data?.state, ADVANCED: phaseBoardAdvanced.data?.state }}
          lessonsByPhase={{
            BASIC: itemsByPhase("BASIC")
              .filter((lesson) => lesson.state === "UNSCHEDULED")
              .map((lesson) => ({ lessonId: lesson.lessonId, label: labelFor(lesson.lessonId) })),
            ADVANCED: itemsByPhase("ADVANCED")
              .filter((lesson) => lesson.state === "UNSCHEDULED")
              .map((lesson) => ({ lessonId: lesson.lessonId, label: labelFor(lesson.lessonId) })),
          }}
          pending={phaseBoardBasic.isFetching || phaseBoardAdvanced.isFetching}
          onConfirm={confirmManualDates}
        />

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Participants</h2>
          <hr className={styles.hairline} />
          {(participants.data?.participants ?? []).map((p) => (
            <div className={styles.sessionRow} key={p.membershipId}>
              {editing?.id === p.membershipId ? (
                <>
                  <span className={styles.actions}>
                    <input
                      className={styles.input}
                      value={editing.name}
                      onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    />
                    <input
                      className={styles.input}
                      type="email"
                      placeholder="email (optional)"
                      value={editing.email}
                      onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                    />
                  </span>
                  <span className={styles.actions}>
                    <button
                      className={styles.primary}
                      disabled={updateParticipant.isPending}
                      onClick={saveEdit}>
                      Save
                    </button>
                    <button className={styles.ghost} onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </span>
                </>
              ) : (
                <>
                  <span>
                    {p.displayName} <span className={styles.muted}>({p.role.toLowerCase()})</span>
                    {p.email ? ` - ${p.email}` : " - no email"}
                  </span>
                  <span className={styles.actions}>
                    {p.email && p.emailConfirmed && (
                      <span className={styles.tag}>Confirmed by participant</span>
                    )}
                    {p.email && !p.emailConfirmed && <span className={styles.tag}>Unconfirmed</span>}
                    {!p.accountLinked && (
                      <button
                        className={styles.ghost}
                        onClick={() =>
                          setEditing({ id: p.membershipId, name: p.displayName, email: p.email ?? "" })
                        }>
                        Edit
                      </button>
                    )}
                    {p.role !== "INSTRUCTOR" &&
                      (() => {
                        const active = activeLinksFor(p.membershipId).length > 0;
                        return (
                          <>
                            {active && <span className={styles.tag}>Link active</span>}
                            {confirmReplace === p.membershipId ? (
                              <button
                                className={styles.primary}
                                style={{ minHeight: 44 }}
                                disabled={issueLink.isPending}
                                onClick={() => getLink(p.membershipId, true)}>
                                Yes, replace (old link stops)
                              </button>
                            ) : (
                              <button
                                className={styles.ghost}
                                style={{ minHeight: 44 }}
                                disabled={issueLink.isPending}
                                onClick={() =>
                                  active ? setConfirmReplace(p.membershipId) : getLink(p.membershipId, false)
                                }>
                                {active ? "Replace link" : "Get personal link"}
                              </button>
                            )}
                            {active && (
                              <button
                                className={styles.ghost}
                                style={{ minHeight: 44 }}
                                disabled={revokeLink.isPending}
                                onClick={() => revokeActive(p.membershipId)}>
                                Revoke link
                              </button>
                            )}
                          </>
                        );
                      })()}
                  </span>
                </>
              )}
              {shownLink?.membershipId === p.membershipId && (
                <div role="group" aria-label="New personal link">
                  <p className={styles.muted}>
                    Shown once. It is not stored and not emailed. Anyone with it can act as {p.displayName}.
                  </p>
                  <input
                    className={styles.linkInput}
                    readOnly
                    aria-label="Personal link"
                    value={shownLink.url}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <span className={styles.actions}>
                    <button className={styles.primary} style={{ minHeight: 44 }} onClick={copyShown}>
                      Copy link
                    </button>
                    <button
                      className={styles.ghost}
                      style={{ minHeight: 44 }}
                      onClick={() => setShownLink(null)}>
                      Hide
                    </button>
                  </span>
                </div>
              )}
            </div>
          ))}
          <p className={styles.muted}>
            Add a participant. Email is optional - without one you reach them by handing them their personal
            link directly. Notices stay off until you approve the wording.
          </p>
          <div className={styles.actions}>
            <input
              className={styles.input}
              placeholder="Full name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              className={styles.input}
              type="email"
              placeholder="email (optional)"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
            <select
              className={styles.input}
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as "STUDENT" | "OBSERVER")}>
              <option value="STUDENT">Student</option>
              <option value="OBSERVER">Observer</option>
            </select>
            <button
              className={styles.primary}
              disabled={addParticipants.isPending || newName.trim().length === 0}
              onClick={addParticipant}>
              Add
            </button>
          </div>
        </section>

        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Add an event</h2>
          <hr className={styles.hairline} />
          <p className={styles.muted}>
            A clinic, presentation or any other session, with its own length, placed after the item you pick.
            A session shorter than 90 minutes starts at the slot start and fits inside the slot students
            marked. A longer one needs a custom time every attendee agrees to.
          </p>
          <div className={styles.actions}>
            <select
              className={styles.input}
              value={evPhase}
              onChange={(e) => {
                setEvPhase(e.target.value as Phase);
                setEvAfter("");
              }}>
              <option value="BASIC">Basic Phase</option>
              <option value="ADVANCED">Advanced Phase</option>
            </select>
            <input
              className={styles.input}
              placeholder="Title"
              value={evTitle}
              onChange={(e) => setEvTitle(e.target.value)}
            />
            <input
              className={styles.input}
              inputMode="numeric"
              aria-label="Length in minutes"
              placeholder="minutes"
              value={evLength}
              onChange={(e) => setEvLength(e.target.value)}
            />
            <select
              className={styles.input}
              aria-label="Place after"
              value={evAfter}
              onChange={(e) => setEvAfter(e.target.value)}>
              <option value="">First in the phase</option>
              {[...d.scheduled, ...d.unscheduled]
                .filter((l) => l.phase === evPhase)
                .sort((a, b) => a.sequence - b.sequence || a.position - b.position)
                .map((l) => (
                  <option key={l.lessonId} value={String(l.lessonId)}>
                    After: {l.kind === "EVENT" ? l.title : `${l.position}. ${l.title}`}
                  </option>
                ))}
            </select>
            <select
              className={styles.input}
              aria-label="Online or physical"
              value={evMode}
              onChange={(e) => setEvMode(e.target.value as typeof evMode)}>
              <option value="EITHER">Online or physical</option>
              <option value="PHYSICAL_ONLY">Physical only</option>
              <option value="ONLINE_ONLY">Online only</option>
            </select>
          </div>
          <label className={styles.muted}>
            <input type="checkbox" checked={evAudience} onChange={(e) => setEvAudience(e.target.checked)} />{" "}
            Every student and I must attend (required)
          </label>{" "}
          <button
            className={styles.primary}
            disabled={
              createLesson.isPending ||
              !evAudience ||
              evTitle.trim().length === 0 ||
              !Number.isInteger(Number(evLength))
            }
            onClick={addEvent}>
            Add event
          </button>
        </section>

        <div className={styles.folio}>
          <span>Angel Academy</span>
          <span>{d.cohortName}</span>
        </div>
      </div>
    </div>
  );
}
