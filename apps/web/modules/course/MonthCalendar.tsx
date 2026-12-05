"use client";

import { useMemo, useState } from "react";

import styles from "./course-ink.module.css";
import monthStyles from "./course-month.module.css";
import { monthWeeks, monthsOf } from "./monthGrid";

export type Slot = "AM" | "PM";

const SLOT_LABEL: Record<Slot, string> = {
  AM: "10:00 - 11:30",
  PM: "15:00 - 16:30",
};

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Month view: every offered day has an AM and a PM button; tap to mark free,
// tap again to clear. Days that are not offered are shown dimmed and cannot
// be marked. Nothing is typed.
export function MonthCalendar({
  dates,
  marks,
  onToggle,
}: {
  dates: string[];
  marks: Set<string>;
  onToggle: (date: string, slot: Slot) => void;
}) {
  const months = useMemo(() => monthsOf(dates), [dates]);
  const offered = useMemo(() => new Set(dates), [dates]);
  const [idx, setIdx] = useState(0);
  const month = months[Math.min(idx, months.length - 1)];
  const weeks = monthWeeks(month, offered);
  const name = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-SG", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <div>
      <div className={monthStyles.nav}>
        <button
          className={styles.ghost}
          disabled={idx <= 0}
          onClick={() => setIdx(idx - 1)}
          aria-label="Previous month"
        >
          Previous
        </button>
        <span className={monthStyles.monthName}>{name}</span>
        <button
          className={styles.ghost}
          disabled={idx >= months.length - 1}
          onClick={() => setIdx(idx + 1)}
          aria-label="Next month"
        >
          Next
        </button>
      </div>
      <div className={monthStyles.cal}>
        {DOW.map((n) => (
          <div className={monthStyles.dow} key={n}>
            {n}
          </div>
        ))}
        {weeks.flat().map((c, i) =>
          c === null ? (
            <div key={`b${i}`} />
          ) : (
            <div
              className={`${monthStyles.day} ${
                c.offered ? "" : monthStyles.off
              }`}
              key={c.date}
            >
              <span className={monthStyles.num}>{c.day}</span>
              {c.offered &&
                (["AM", "PM"] as const).map((slot) => {
                  const on = marks.has(`${c.date}#${slot}`);
                  return (
                    <button
                      key={slot}
                      className={`${monthStyles.slotBtn} ${
                        on ? monthStyles.slotBtnOn : ""
                      }`}
                      aria-pressed={on}
                      aria-label={`${c.date} ${
                        slot === "AM" ? "morning" : "afternoon"
                      } ${SLOT_LABEL[slot]}`}
                      onClick={() => onToggle(c.date, slot)}
                    >
                      {slot}
                    </button>
                  );
                })}
            </div>
          )
        )}
      </div>
      <p className={styles.muted}>
        AM is {SLOT_LABEL.AM}, PM is {SLOT_LABEL.PM}. Tap to mark yourself free,
        tap again to clear.
      </p>
    </div>
  );
}
