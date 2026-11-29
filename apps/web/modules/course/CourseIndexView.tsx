"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { trpc } from "app/_trpc/trpc";

import styles from "./course-ink.module.css";
import idx from "./course-index.module.css";

type Role = "STUDENT" | "INSTRUCTOR" | "OBSERVER";
const ROLE_LABEL: Record<Role, string> = {
  INSTRUCTOR: "Instructor",
  STUDENT: "Student",
  OBSERVER: "Observer",
};
const PHASE_LABEL: Record<string, string> = { BASIC: "Basic", ADVANCED: "Advanced" };


// Creates a cohort through the existing viewer.course.cohorts.create mutation;
// the server makes the caller its INSTRUCTOR. The name is typed by the user:
// nothing is pre-filled or invented here. Timezone defaults to Singapore.
function NewCohortForm() {
  const router = useRouter();
  const create = trpc.viewer.course.cohorts.create.useMutation();
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("Asia/Singapore");
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || create.isPending) return;
    setError(null);
    try {
      const cohort = await create.mutateAsync({ name: trimmed, timezone: timezone.trim() || undefined });
      router.push(`/course/cohorts/${cohort.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the cohort.");
    }
  };

  return (
    <form onSubmit={submit} aria-label="New cohort">
      <h2 className={idx.name}>New cohort</h2>
      <p className={idx.meta}>You become its instructor. Nothing is sent to anyone.</p>
      <div className={styles.actions}>
        <input
          className={styles.input}
          aria-label="Cohort name"
          placeholder="Cohort name"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className={styles.input}
          aria-label="Timezone"
          maxLength={64}
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
        />
        <button className={styles.primary} type="submit" disabled={!trimmed || create.isPending}>
          {create.isPending ? "Creating..." : "Create cohort"}
        </button>
      </div>
      {error && <p className={styles.muted} role="alert">{error}</p>}
    </form>
  );
}

// Entry page for the course calendar: lists every cohort the signed-in user
// belongs to. Instructors open the console; students and observers use the
// personal join link they were given (no member-session participant route
// exists yet), so no link is invented for them.
export default function CourseIndexView() {
  const mine = trpc.viewer.course.cohorts.listMine.useQuery();

  const frame = (body: React.ReactNode) => (
    <div className={styles.shell}>
      <div className={styles.inner}>
        <hr className={styles.toprule} />
        <div className={styles.chrome}>
          <span className={styles.kicker}>Course calendar</span>
        </div>
        <h1 className={styles.title}>Your cohorts</h1>
        {body}
      </div>
    </div>
  );

  if (mine.isPending) {
    return frame(<p className={styles.muted}>Loading cohorts...</p>);
  }
  if (mine.error || !mine.data) {
    return frame(<p className={styles.muted}>Could not load your cohorts. Sign in and try again.</p>);
  }
  if (mine.data.length === 0) {
    return frame(
      <>
        <p className={styles.muted}>
          You are not in any cohort yet. Use the personal link your instructor sent you.
        </p>
        <NewCohortForm />
      </>
    );
  }

  return frame(
    <>
      <p className={styles.subtitle}>
        {mine.data.length} {mine.data.length === 1 ? "cohort" : "cohorts"}
      </p>
      <ul className={idx.list}>
        {mine.data.map((c) => {
          const role = c.role as Role;
          const open = c.openPhases.map((p) => PHASE_LABEL[p] ?? p);
          return (
            <li key={`${c.cohortId}-${role}`} className={idx.item}>
              <div>
                <h2 className={idx.name}>
                  {role === "INSTRUCTOR" ? (
                    <Link className={idx.link} href={`/course/cohorts/${c.cohortId}`}>
                      {c.name}
                    </Link>
                  ) : (
                    c.name
                  )}
                </h2>
                <p className={idx.meta}>
                  {c.timezone} · {open.length ? `Open: ${open.join(", ")}` : "No phase open yet"}
                </p>
                {role !== "INSTRUCTOR" && (
                  <p className={idx.meta}>Use your personal join link to pick dates.</p>
                )}
              </div>
              <div className={idx.side}>
                <span className={styles.tag}>{ROLE_LABEL[role] ?? role}</span>
                {role === "INSTRUCTOR" && (
                  <Link className={styles.ghost} href={`/course/cohorts/${c.cohortId}`}>
                    Open console
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <NewCohortForm />
    </>
  );
}
