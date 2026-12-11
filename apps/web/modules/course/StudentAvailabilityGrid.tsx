"use client";

import { useMemo, useState } from "react";
import styles from "./course-ink.module.css";
import monthStyles from "./course-month.module.css";
import { monthWeeks, monthsOf } from "./monthGrid";

type Slot = "AM" | "PM";
type Props = {
  dates: string[];
  marks: Set<string>;
  lockedMarks: Set<string>;
  lockedDates: Set<string>;
  saving: boolean;
  error: string | null;
  saved: boolean;
  onToggle: (date: string, slot: Slot) => void;
  onSave: () => void;
};
const SLOT_LABEL: Record<Slot, string> = { AM: "10:00 - 11:30", PM: "15:00 - 16:30" };
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function StudentAvailabilityGrid({
  dates,
  marks,
  lockedMarks,
  lockedDates,
  saving,
  error,
  saved,
  onToggle,
  onSave,
}: Props) {
  const months = useMemo(() => monthsOf(dates), [dates]);
  const offered = useMemo(() => new Set(dates), [dates]);
  const [idx, setIdx] = useState(0);
  const month = months[Math.min(idx, months.length - 1)];
  const weeks = month ? monthWeeks(month, offered) : [];
  const name = month
    ? new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-SG", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";
  return (
    <section className={styles.section} aria-label="Your availability">
      <h2 className={styles.sectionTitle}>Your availability</h2>
      <hr className={styles.hairline} />
      <p className={styles.muted}>
        Mark every date and block that could work for you. A mark applies to any open phase where that date is
        eligible. AM and PM are alternatives, not consent to two sessions.
      </p>
      {dates.length === 0 ? (
        <p className={styles.muted}>There are no eligible dates to mark right now.</p>
      ) : (
        <>
          <div className={monthStyles.nav}>
            <button
              className={styles.ghost}
              disabled={idx <= 0}
              onClick={() => setIdx(idx - 1)}
              aria-label="Previous month">
              Previous
            </button>
            <span className={monthStyles.monthName}>{name}</span>
            <button
              className={styles.ghost}
              disabled={idx >= months.length - 1}
              onClick={() => setIdx(idx + 1)}
              aria-label="Next month">
              Next
            </button>
          </div>
          <div className={monthStyles.cal}>
            {DOW.map((day) => (
              <div className={monthStyles.dow} key={day}>
                {day}
              </div>
            ))}
            {weeks.flat().map((cell, index) =>
              cell === null ? (
                <div key={`blank-${index}`} />
              ) : (
                <div className={`${monthStyles.day} ${cell.offered ? "" : monthStyles.off}`} key={cell.date}>
                  <span className={monthStyles.num}>{cell.day}</span>
                  {cell.offered &&
                    (["AM", "PM"] as const).map((slot) => {
                      const key = `${cell.date}#${slot}`;
                      const checked = marks.has(key);
                      const locked = lockedMarks.has(key) || lockedDates.has(cell.date);
                      return (
                        <span key={slot} className={monthStyles.slotControl}>
                          <button
                            className={`${monthStyles.slotBtn} ${checked ? monthStyles.slotBtnOn : ""}`}
                            aria-pressed={checked}
                            aria-label={`${cell.date} ${slot === "AM" ? "morning" : "afternoon"} ${SLOT_LABEL[slot]}${locked ? ", confirmed and read-only" : ""}`}
                            disabled={locked}
                            onClick={() => onToggle(cell.date, slot)}>
                            {slot}
                          </button>
                          {locked && checked && <small aria-hidden="true">Confirmed</small>}
                        </span>
                      );
                    })}
                </div>
              )
            )}
          </div>
          <p className={styles.muted}>
            AM is {SLOT_LABEL.AM}, PM is {SLOT_LABEL.PM}. Tap to mark yourself free, tap again to clear.
          </p>
          <div className={styles.actions}>
            <button className={styles.primary} disabled={saving} onClick={onSave}>
              {saving ? "Saving..." : "Save availability"}
            </button>
            {saved && <span className={styles.muted}>Saved.</span>}
          </div>
        </>
      )}
      {error && (
        <p className={styles.notice} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
