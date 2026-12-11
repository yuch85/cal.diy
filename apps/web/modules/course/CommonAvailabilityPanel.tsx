import { useState } from "react";
import type { CoursePhaseState, DateAvailability, Phase, PhaseBoard, Slot } from "./commonAvailability";
import { buildDateAvailability } from "./commonAvailability";
import styles from "./course-ink.module.css";

type LessonChoice = { lessonId: number; label: string };
type Props = {
  phases: Phase[];
  datesByPhase: Record<Phase, string[]>;
  boards: Partial<Record<Phase, PhaseBoard>>;
  states: Partial<Record<Phase, CoursePhaseState>>;
  lessonsByPhase: Partial<Record<Phase, LessonChoice[]>>;
  pending: boolean;
  onConfirm: (
    phase: Phase,
    slots: { lessonId: number; date: string; slot: Slot }[],
    allowSameDay: boolean
  ) => Promise<void>;
};

const PHASE_LABEL: Record<Phase, string> = { BASIC: "Basic", ADVANCED: "Advanced" };
const keyOf = (date: string, slot: Slot) => `${date}#${slot}`;

export function CommonAvailabilityPanel({
  phases,
  datesByPhase,
  boards,
  states,
  lessonsByPhase,
  pending,
  onConfirm,
}: Props) {
  const dates = Array.from(new Set(phases.flatMap((phase) => datesByPhase[phase] ?? []))).sort();
  const availability: Partial<Record<Phase, DateAvailability[]>> = {};
  const byDate: Partial<Record<Phase, Map<string, DateAvailability>>> = {};
  for (const phase of phases) {
    availability[phase] = buildDateAvailability(datesByPhase[phase] ?? [], boards[phase]);
    byDate[phase] = new Map(availability[phase]!.map((row) => [row.date, row]));
  }

  const [chosen, setChosen] = useState<Partial<Record<Phase, Record<number, string>>>>({});
  const [saving, setSaving] = useState<Phase | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Phase | null>(null);
  const [allowSameDay, setAllowSameDay] = useState(false);

  const candidates = (phase: Phase) => {
    const seen = new Set<string>();
    return (availability[phase] ?? []).flatMap((row) =>
      row.common.flatMap((slot) => {
        const key = keyOf(row.date, slot);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ key, date: row.date, slot }];
      })
    );
  };

  const confirm = async (phase: Phase) => {
    const lessons = lessonsByPhase[phase] ?? [];
    const selected = chosen[phase] ?? {};
    const slots = lessons.map((lesson) => {
      const key = selected[lesson.lessonId];
      const choice = candidates(phase).find((candidate) => candidate.key === key);
      return choice ? { lessonId: lesson.lessonId, date: choice.date, slot: choice.slot } : null;
    });
    if (slots.some((slot) => slot === null)) {
      setError(`Choose an available date and block for every remaining ${PHASE_LABEL[phase]} session.`);
      return;
    }
    const concrete = slots as { lessonId: number; date: string; slot: Slot }[];
    if (!allowSameDay && new Set(concrete.map((slot) => slot.date)).size !== concrete.length) {
      setError("Two sessions on one date require the explicit allow-same-day option.");
      return;
    }
    setError(null);
    setSaved(null);
    setSaving(phase);
    try {
      await onConfirm(phase, concrete, allowSameDay);
      setSaved(phase);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not confirm the selected dates.");
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className={styles.section} aria-label="Common availability">
      <h2 className={styles.sectionTitle}>Common availability</h2>
      <hr className={styles.hairline} />
      <p className={styles.muted}>
        Dates are listed once. AM and PM show who is available; common blocks include every student and you.
        Observers are listed but do not block unless required for a specific lesson.
      </p>
      {dates.length === 0 ? (
        <p className={styles.muted}>Open a phase and set its offered dates to see the common availability.</p>
      ) : (
        <div role="table" aria-label="Availability by course date">
          <div className={styles.commonHeader} role="row">
            <span role="columnheader">Date</span>
            {phases.map((phase) => (
              <span role="columnheader" key={phase}>
                {PHASE_LABEL[phase]}
              </span>
            ))}
          </div>
          {dates.map((date) => (
            <div className={styles.commonDateRow} role="row" key={date}>
              <strong role="rowheader">{date}</strong>
              {phases.map((phase) => {
                const row = byDate[phase]?.get(date);
                if (!row)
                  return (
                    <span className={styles.muted} key={phase}>
                      Not offered
                    </span>
                  );
                const marks = boards[phase]?.participants ?? [];
                return (
                  <span className={styles.commonPhaseCell} key={phase}>
                    {(["AM", "PM"] as const).map((slot) => {
                      const names = row[slot];
                      return (
                        <span key={slot}>
                          <span className={row.common.includes(slot) ? styles.commonSlot : styles.muted}>
                            {slot}
                            {row.common.includes(slot) ? " common" : ""}
                          </span>
                          <span className={styles.muted}>
                            {names.length ? `: ${names.join(", ")}` : ": no marks"}
                          </span>
                        </span>
                      );
                    })}
                    {marks.length === 0 && (
                      <span className={styles.muted}>No participant responses yet.</span>
                    )}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {phases.map((phase) => {
        const lessons = lessonsByPhase[phase] ?? [];
        const phaseState = states[phase];
        if (lessons.length === 0 || (phaseState !== "COLLECTING" && phaseState !== "COMMON_FOUND"))
          return null;
        const options = candidates(phase);
        return (
          <div key={phase} className={styles.commonFinalDates}>
            <h3 className={styles.sectionTitle}>{PHASE_LABEL[phase]} final dates</h3>
            <p className={styles.muted}>
              Pick one common date and block for each remaining session. This uses the instructor&apos;s
              manual selection, separate from Propose schedule.
            </p>
            {lessons.map((lesson) => (
              <label className={styles.commonLessonChoice} key={lesson.lessonId}>
                <span>{lesson.label}</span>
                <select
                  aria-label={`${PHASE_LABEL[phase]} final date for ${lesson.label}`}
                  value={chosen[phase]?.[lesson.lessonId] ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setChosen((prev) => ({
                      ...prev,
                      [phase]: { ...(prev[phase] ?? {}), [lesson.lessonId]: value },
                    }));
                    setError(null);
                    setSaved(null);
                  }}>
                  <option value="">Choose a common date and block</option>
                  {options.map((option) => (
                    <option value={option.key} key={option.key}>
                      {option.date} {option.slot}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label className={styles.commonSameDay}>
              <input
                type="checkbox"
                checked={allowSameDay}
                onChange={(event) => setAllowSameDay(event.target.checked)}
              />
              Allow two sessions on the same date
            </label>
            <div className={styles.actions}>
              <button
                className={styles.primary}
                disabled={pending || saving !== null || options.length === 0}
                onClick={() => confirm(phase)}>
                {saving === phase ? "Confirming..." : `Confirm ${PHASE_LABEL[phase]} dates`}
              </button>
              {saved === phase && <span className={styles.tag}>Dates confirmed</span>}
            </div>
          </div>
        );
      })}
      {error && (
        <p className={styles.notice} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
