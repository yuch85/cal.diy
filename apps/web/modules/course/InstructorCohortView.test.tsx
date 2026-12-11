import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useQuery = vi.fn();
const setMineMutate = vi.fn();
const participantsQuery = vi.fn();
const setOfferedMutate = vi.fn();
const openPhaseMutate = vi.fn();
const proposeMutate = vi.fn();
const confirmMutate = vi.fn();
const meetingUrlMutate = vi.fn();
const statusMutate = vi.fn();
const rescheduleMutate = vi.fn();
const addParticipantsMutate = vi.fn();
const updateParticipantMutate = vi.fn();
const createMutate = vi.fn();
const updateLessonMutate = vi.fn();
const deleteLessonMutate = vi.fn();
const reorderMutate = vi.fn();
const linksListQuery = vi.fn();
const issueMutate = vi.fn();
const revokeMutate = vi.fn();
const phaseBoardQuery = vi.fn();

vi.mock("app/_trpc/trpc", () => ({
  trpc: {
    viewer: {
      course: {
        cohorts: {
          myDashboard: { useQuery: (...args: unknown[]) => useQuery(...args) },
          listParticipants: { useQuery: (...args: unknown[]) => participantsQuery(...args) },
          addParticipants: { useMutation: () => ({ mutateAsync: addParticipantsMutate, isPending: false }) },
          updateParticipant: {
            useMutation: () => ({ mutateAsync: updateParticipantMutate, isPending: false }),
          },
          setOfferedDates: { useMutation: () => ({ mutateAsync: setOfferedMutate, isPending: false }) },
          openPhase: { useMutation: () => ({ mutateAsync: openPhaseMutate, isPending: false }) },
        },
        links: {
          list: { useQuery: (...args: unknown[]) => linksListQuery(...args) },
          issue: { useMutation: () => ({ mutateAsync: issueMutate, isPending: false }) },
          revoke: { useMutation: () => ({ mutateAsync: revokeMutate, isPending: false }) },
        },
        availability: {
          setMine: { useMutation: () => ({ mutateAsync: setMineMutate, isPending: false }) },
          listForPhase: { useQuery: (...args: unknown[]) => phaseBoardQuery(...args) },
        },
        rounds: {
          proposeSchedule: { useMutation: () => ({ mutateAsync: proposeMutate, isPending: false }) },
          confirmSchedule: { useMutation: () => ({ mutateAsync: confirmMutate, isPending: false }) },
          requestReschedule: { useMutation: () => ({ mutateAsync: rescheduleMutate, isPending: false }) },
        },
        lessons: {
          setAssignmentStatus: { useMutation: () => ({ mutateAsync: statusMutate, isPending: false }) },
          setMeetingUrls: { useMutation: () => ({ mutateAsync: meetingUrlMutate, isPending: false }) },
          create: { useMutation: () => ({ mutateAsync: createMutate, isPending: false }) },
          update: { useMutation: () => ({ mutateAsync: updateLessonMutate, isPending: false }) },
          delete: { useMutation: () => ({ mutateAsync: deleteLessonMutate, isPending: false }) },
          reorder: { useMutation: () => ({ mutateAsync: reorderMutate, isPending: false }) },
        },
      },
    },
  },
}));

import InstructorCohortView from "./InstructorCohortView";

const dashboardData = {
  cohortId: 1,
  cohortName: "Angel Academy Jan 2027",
  timezone: "Asia/Singapore",
  marking: {
    datesByPhase: { BASIC: ["2027-01-05", "2027-01-06"], ADVANCED: [] },
    provisional: false,
    myMarks: { BASIC: [], ADVANCED: [] },
  },
  attention: [
    { phase: "BASIC", state: "RESPONDED", roundRevision: 1, open: true, cancelledNotReplaced: 1 },
    { phase: "ADVANCED", state: "PHASE_NOT_OPEN", roundRevision: 1, open: false, cancelledNotReplaced: 0 },
  ],
  scheduled: [
    {
      lessonId: 10,
      phase: "BASIC",
      position: 1,
      kind: "LESSON",
      sequence: 1,
      title: "Decompose a legal workflow",
      state: "SCHEDULED",
      date: "2027-01-05",
      startTime: "10:00",
      endTime: "11:30",
    },
    {
      lessonId: 11,
      phase: "BASIC",
      position: 2,
      kind: "LESSON",
      sequence: 2,
      title: "Direct Claude Code",
      state: "CANCELLED",
      date: "2027-01-06",
      startTime: "10:00",
      endTime: "11:30",
    },
    {
      lessonId: 13,
      phase: "BASIC",
      position: 4,
      kind: "LESSON",
      sequence: 4,
      title: "Capstone review",
      state: "HELD",
      date: "2026-12-29",
      startTime: "10:00",
      endTime: "11:30",
    },
  ],
  unscheduled: [
    {
      lessonId: 12,
      phase: "BASIC",
      position: 3,
      kind: "LESSON",
      sequence: 3,
      title: "Review the gold set",
      length: 60,
      meetingUrl: null,
      state: "UNSCHEDULED",
      date: null,
      startTime: null,
      endTime: null,
    },
  ],
  proposals: [],
};

const participantsData = {
  cohortId: 1,
  participants: [
    {
      membershipId: 1,
      displayName: "Teo",
      email: "instructor@example.com",
      emailConfirmed: false,
      role: "INSTRUCTOR",
      accountLinked: true,
    },
    {
      membershipId: 55,
      displayName: "Alice",
      email: "alice@example.com",
      emailConfirmed: true,
      role: "STUDENT",
      accountLinked: false,
    },
    {
      membershipId: 56,
      displayName: "Bob",
      email: null,
      emailConfirmed: false,
      role: "OBSERVER",
      accountLinked: false,
    },
  ],
};

describe("InstructorCohortView", () => {
  beforeEach(() => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, refetch: vi.fn() });
    phaseBoardQuery.mockImplementation(({ phase }: { phase: string }) => ({
      isPending: false,
      data:
        phase === "BASIC"
          ? {
              state: "COLLECTING",
              participants: [
                {
                  membershipId: 1,
                  displayName: "Teo",
                  role: "INSTRUCTOR",
                  marks: [
                    { date: "2027-01-05", slot: "AM" },
                    { date: "2027-01-06", slot: "PM" },
                  ],
                },
                {
                  membershipId: 55,
                  displayName: "Alice",
                  role: "STUDENT",
                  marks: [
                    { date: "2027-01-05", slot: "AM" },
                    { date: "2027-01-06", slot: "PM" },
                  ],
                },
                {
                  membershipId: 56,
                  displayName: "Bob",
                  role: "OBSERVER",
                  marks: [{ date: "2027-01-05", slot: "PM" }],
                },
              ],
            }
          : { state: "COLLECTING", participants: [] },
      error: null,
    }));
    participantsQuery.mockReturnValue({
      isPending: false,
      data: participantsData,
      error: null,
      refetch: vi.fn(),
    });
    linksListQuery.mockReturnValue({ data: [], refetch: vi.fn() });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("uses the instructor-only phase boards to show a date-by-date common availability and manual phase choices", async () => {
    const data = {
      ...dashboardData,
      marking: {
        ...dashboardData.marking,
        datesByPhase: { BASIC: ["2027-01-05", "2027-01-06"], ADVANCED: ["2027-01-06", "2027-01-07"] },
      },
      unscheduled: [
        ...dashboardData.unscheduled,
        {
          lessonId: 20,
          phase: "ADVANCED",
          position: 1,
          kind: "LESSON",
          sequence: 1,
          title: "Advanced Day 1",
          length: 90,
          meetingUrl: null,
          state: "UNSCHEDULED",
          date: null,
          startTime: null,
          endTime: null,
        },
      ],
      attention: [
        ...dashboardData.attention,
        {
          phase: "ADVANCED",
          state: "NEEDS_AVAILABILITY",
          roundRevision: 1,
          open: true,
          cancelledNotReplaced: 0,
        },
      ],
    };
    useQuery.mockReturnValue({ isPending: false, data, refetch: vi.fn() });
    phaseBoardQuery.mockImplementation(({ phase }: { phase: string }) => ({
      isPending: false,
      data: {
        state: "COLLECTING",
        participants:
          phase === "BASIC"
            ? [
                {
                  membershipId: 1,
                  displayName: "Teo",
                  role: "INSTRUCTOR",
                  marks: [
                    { date: "2027-01-05", slot: "AM" },
                    { date: "2027-01-06", slot: "PM" },
                  ],
                },
                {
                  membershipId: 55,
                  displayName: "Alice",
                  role: "STUDENT",
                  marks: [
                    { date: "2027-01-05", slot: "AM" },
                    { date: "2027-01-06", slot: "PM" },
                  ],
                },
                {
                  membershipId: 56,
                  displayName: "Bob",
                  role: "OBSERVER",
                  marks: [{ date: "2027-01-05", slot: "PM" }],
                },
              ]
            : [
                {
                  membershipId: 1,
                  displayName: "Teo",
                  role: "INSTRUCTOR",
                  marks: [{ date: "2027-01-06", slot: "PM" }],
                },
                {
                  membershipId: 55,
                  displayName: "Alice",
                  role: "STUDENT",
                  marks: [{ date: "2027-01-06", slot: "PM" }],
                },
              ],
      },
    }));
    render(<InstructorCohortView cohortId={1} />);
    expect(await screen.findByRole("heading", { name: "Common availability" })).toBeTruthy();
    expect(screen.getByText("2027-01-05")).toBeTruthy();
    expect(screen.getByText("2027-01-07")).toBeTruthy();
    expect(screen.getAllByText(/AM common/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Not offered/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Observers are/)).toBeTruthy();
    expect(screen.getByLabelText(/Basic final date.*Review the gold set/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Basic final date.*Review the gold set/), {
      target: { value: "2027-01-05#AM" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Basic dates" }));
    await waitFor(() => expect(confirmMutate).toHaveBeenCalled());
  });

  it("allows manual confirmation with only Basic open and does not refetch the disabled phase", async () => {
    const dashboardRefetch = vi.fn().mockRejectedValue(new Error("refresh failed"));
    const basicRefetch = vi.fn().mockResolvedValue(undefined);
    const advancedRefetch = vi.fn().mockResolvedValue(undefined);
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, refetch: dashboardRefetch });
    phaseBoardQuery.mockImplementation(({ phase }: { phase: string }, options: { enabled?: boolean }) => ({
      isPending: options.enabled === false,
      isFetching: false,
      data:
        phase === "BASIC"
          ? {
              state: "COLLECTING",
              participants: [
                {
                  membershipId: 1,
                  displayName: "Teo",
                  role: "INSTRUCTOR",
                  marks: [{ date: "2027-01-05", slot: "AM" }],
                },
                {
                  membershipId: 55,
                  displayName: "Alice",
                  role: "STUDENT",
                  marks: [{ date: "2027-01-05", slot: "AM" }],
                },
              ],
            }
          : undefined,
      refetch: phase === "BASIC" ? basicRefetch : advancedRefetch,
    }));
    render(<InstructorCohortView cohortId={1} />);
    const select = await screen.findByLabelText(/Basic final date.*Review the gold set/);
    fireEvent.change(select, { target: { value: "2027-01-05#AM" } });
    const confirmButton = screen.getByRole("button", { name: "Confirm Basic dates" });
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);
    await waitFor(() => expect(confirmMutate).toHaveBeenCalled());
    expect(basicRefetch).toHaveBeenCalledTimes(1);
    expect(advancedRefetch).not.toHaveBeenCalled();
    expect(await screen.findByText(/dates confirmed, but the view could not refresh/)).toBeTruthy();
    expect(screen.queryByText("Could not confirm the selected dates.")).toBeNull();
  });

  it("flags the cancelled-not-replaced lesson and restores it explicitly", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<InstructorCohortView cohortId={1} />);
    expect(screen.getByText(/cancelled session is not yet replaced/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(statusMutate).toHaveBeenCalledWith({ lessonId: 11, status: "SCHEDULED" }));
  });

  it("tells the instructor when the holiday list ends", () => {
    useQuery.mockReturnValue({
      isPending: false,
      data: { ...dashboardData, marking: { ...dashboardData.marking, holidayListEndsAt: "2027-12-31" } },
      error: null,
      refetch: vi.fn(),
    });
    render(<InstructorCohortView cohortId={1} />);
    expect(screen.getAllByRole("note")[0].textContent).toMatch(/holiday list ends 2027-12-31/);
  });

  it("marks a scheduled session held", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark held" }));
    await waitFor(() => expect(statusMutate).toHaveBeenCalledWith({ lessonId: 10, status: "HELD" }));
  });

  it("saves instructor-defined offered dates", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Save offered dates" }));
    await waitFor(() =>
      expect(setOfferedMutate).toHaveBeenCalledWith({
        cohortId: 1,
        phase: "BASIC",
        dates: ["2027-01-05", "2027-01-06"],
      })
    );
  });

  it("fills a start-to-end range with working days only, then saves exactly that list", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-30T03:00:00Z") });
    try {
      useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
      render(<InstructorCohortView cohortId={1} />);
      fireEvent.change(screen.getByLabelText("Basic Phase range start"), { target: { value: "2027-01-04" } });
      fireEvent.change(screen.getByLabelText("Basic Phase range end"), { target: { value: "2027-01-11" } });
      fireEvent.click(screen.getAllByRole("button", { name: "Add working days" })[0]);
      expect(screen.getByRole("status").textContent).toMatch(/6 working days.*Skipped 2 weekend days/);
      expect(screen.getByRole("status").textContent).toMatch(/Not saved yet/);
      expect(setOfferedMutate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Save offered dates" }));
      await vi.waitFor(() =>
        expect(setOfferedMutate).toHaveBeenCalledWith({
          cohortId: 1,
          phase: "BASIC",
          dates: ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-11"],
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("proposes then confirms the exact reviewed set via proposalHash", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    proposeMutate.mockResolvedValue({
      revision: 1,
      proposalHash: "abc123",
      proposal: [{ lessonId: 10, date: "2027-01-05", slot: "AM", startMin: 600, endMin: 690 }],
    });
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Propose schedule" }));
    await waitFor(() => screen.getByText(/Proposed set - review before confirming/));
    fireEvent.click(screen.getByRole("button", { name: "Confirm this exact set" }));
    await waitFor(() =>
      expect(confirmMutate).toHaveBeenCalledWith({ cohortId: 1, phase: "BASIC", proposalHash: "abc123" })
    );
  });

  it("does not offer to confirm an empty proposal; says there is nothing to schedule", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    confirmMutate.mockClear();
    proposeMutate.mockResolvedValue({ revision: 1, proposalHash: "empty", proposal: [] });
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.click(screen.getByRole("button", { name: "Propose schedule" }));
    await waitFor(() => screen.getByText(/nothing to schedule/i));
    expect(screen.queryByRole("button", { name: "Confirm this exact set" })).toBeNull();
    expect(screen.queryByText(/Proposed set - review before confirming/)).toBeNull();
    expect(confirmMutate).not.toHaveBeenCalled();
  });

  it("lets the instructor mark AM/PM on the offered dates and saves them with setMine", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    setMineMutate.mockReset();
    setMineMutate.mockResolvedValue({});
    render(<InstructorCohortView cohortId={1} />);
    const am = screen.getByRole("button", { name: /2027-01-05 morning/ });
    const pm = screen.getByRole("button", { name: /2027-01-06 afternoon/ });
    expect(am.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(am);
    fireEvent.click(pm);
    expect(am.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Save my availability" }));
    await waitFor(() => expect(setMineMutate).toHaveBeenCalledTimes(1));
    const arg = setMineMutate.mock.calls[0][0];
    expect(arg.cohortId).toBe(1);
    expect(arg.phase).toBe("BASIC");
    expect(
      [...arg.marks].sort((a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date))
    ).toEqual([
      { date: "2027-01-05", slot: "AM" },
      { date: "2027-01-06", slot: "PM" },
    ]);
  });

  it("shows the instructor's saved marks as pressed and clears one on a second tap", async () => {
    useQuery.mockReturnValue({
      isPending: false,
      data: {
        ...dashboardData,
        marking: {
          ...dashboardData.marking,
          myMarks: { BASIC: [{ date: "2027-01-05", slot: "PM" }], ADVANCED: [] },
        },
      },
      error: null,
      refetch: vi.fn(),
    });
    setMineMutate.mockReset();
    setMineMutate.mockResolvedValue({});
    render(<InstructorCohortView cohortId={1} />);
    const pm = screen.getByRole("button", { name: /2027-01-05 afternoon/ });
    expect(pm.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pm);
    expect(pm.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Save my availability" }));
    await waitFor(() =>
      expect(setMineMutate).toHaveBeenCalledWith({ cohortId: 1, phase: "BASIC", marks: [] })
    );
  });

  it("offers no instructor grid until offered dates exist", () => {
    useQuery.mockReturnValue({
      isPending: false,
      data: {
        ...dashboardData,
        marking: { ...dashboardData.marking, datesByPhase: { BASIC: [], ADVANCED: [] } },
      },
      error: null,
      refetch: vi.fn(),
    });
    render(<InstructorCohortView cohortId={1} />);
    expect(screen.getByText("Set offered dates first.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /morning/ })).toBeNull();
  });

  it("lists the roster with email states; edit is offered only for account-less participants", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<InstructorCohortView cohortId={1} />);
    expect(screen.getByText("Confirmed by participant")).toBeTruthy();
    expect(screen.getByText(/no email/)).toBeTruthy();
    // Instructor row is account-linked: no edit. Alice and Bob get one each.
    const roster = within(
      screen.getByRole("heading", { name: "Participants" }).closest("section") as HTMLElement
    );
    expect(roster.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
  });

  it("edits a participant's details through updateParticipant", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<InstructorCohortView cohortId={1} />);
    const roster = within(
      screen.getByRole("heading", { name: "Participants" }).closest("section") as HTMLElement
    );
    fireEvent.click(roster.getAllByRole("button", { name: "Edit" })[0]); // Alice
    const emailInput = screen.getByDisplayValue("alice@example.com");
    fireEvent.change(emailInput, { target: { value: "alice-new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(updateParticipantMutate).toHaveBeenCalledWith({
        cohortId: 1,
        membershipId: 55,
        displayName: "Alice",
        email: "alice-new@example.com",
      })
    );
  });

  it("adds a participant; a blank email is omitted, not sent empty", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    addParticipantsMutate.mockResolvedValue({ added: [{}], existing: [] });
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.change(screen.getByPlaceholderText("Full name"), { target: { value: "  Carol  " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(addParticipantsMutate).toHaveBeenCalledWith({
        cohortId: 1,
        participants: [{ displayName: "Carol", role: "STUDENT" }],
      })
    );
  });

  it("sets a meeting link on ONLY the ticked sessions", async () => {
    meetingUrlMutate.mockResolvedValue({ updated: 1 });
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.change(screen.getByPlaceholderText(/meeting link for the ticked sessions/), {
      target: { value: "https://meet.example.com/abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set link" }));
    await waitFor(() =>
      expect(meetingUrlMutate).toHaveBeenCalledWith({
        cohortId: 1,
        lessonIds: [10],
        meetingUrl: "https://meet.example.com/abc",
      })
    );
  });

  it("Set link and Clear link stay disabled until a session is ticked", () => {
    render(<InstructorCohortView cohortId={1} />);
    expect((screen.getByRole("button", { name: "Clear link" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Set link" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the server's real reason for a non-validation failure, not a catch-all URL message", async () => {
    meetingUrlMutate.mockRejectedValue(
      Object.assign(new Error("Only instructors can do this"), { data: { code: "FORBIDDEN" } })
    );
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.change(screen.getByPlaceholderText(/meeting link for the ticked sessions/), {
      target: { value: "https://meet.example.com/abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set link" }));
    await waitFor(() =>
      expect(screen.getByText(/Could not save the link: Only instructors can do this/)).toBeTruthy()
    );
    expect(screen.queryByText(/not a valid link/)).toBeNull();
  });

  it("says the link is invalid only for a validation failure", async () => {
    meetingUrlMutate.mockRejectedValue(Object.assign(new Error("bad"), { data: { code: "BAD_REQUEST" } }));
    render(<InstructorCohortView cohortId={1} />);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.change(screen.getByPlaceholderText(/meeting link for the ticked sessions/), {
      target: { value: "https://meet.example.com/abc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set link" }));
    await waitFor(() => expect(screen.getByText(/not a valid link/)).toBeTruthy());
  });

  describe("personal links", () => {
    beforeEach(() => {
      useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    });

    it("issues one participant's link, shows it once with a Copy button, and says nothing was emailed", async () => {
      issueMutate.mockResolvedValue({
        issued: [{ membershipId: 55, displayName: "Alice", role: "STUDENT", token: "tok123" }],
        alreadyActive: [],
      });
      render(<InstructorCohortView cohortId={1} />);
      fireEvent.click(screen.getAllByRole("button", { name: "Get personal link" })[0]);
      await waitFor(() => expect(issueMutate).toHaveBeenCalledWith({ cohortId: 1, membershipId: 55 }));
      const field = (await screen.findByLabelText("Personal link")) as HTMLInputElement;
      expect(field.value).toBe(`${window.location.origin}/course/join/tok123`);
      expect(screen.getByText(/Nothing was emailed/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Hide" }));
      expect(screen.queryByLabelText("Personal link")).toBeNull();
    });

    it("replace asks first, then sends replace:true", async () => {
      linksListQuery.mockReturnValue({
        data: [{ membershipId: 55, links: [{ linkId: 9, status: "active" }] }],
        refetch: vi.fn(),
      });
      issueMutate.mockResolvedValue({
        issued: [{ membershipId: 55, displayName: "Alice", role: "STUDENT", token: "t2" }],
        alreadyActive: [],
      });
      render(<InstructorCohortView cohortId={1} />);
      fireEvent.click(screen.getByRole("button", { name: "Replace link" }));
      expect(issueMutate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: /Yes, replace/ }));
      await waitFor(() =>
        expect(issueMutate).toHaveBeenCalledWith({ cohortId: 1, membershipId: 55, replace: true })
      );
    });

    it("revoke calls revoke for the active link only", async () => {
      linksListQuery.mockReturnValue({
        data: [
          {
            membershipId: 55,
            links: [
              { linkId: 9, status: "active" },
              { linkId: 8, status: "revoked" },
            ],
          },
        ],
        refetch: vi.fn(),
      });
      revokeMutate.mockResolvedValue({});
      render(<InstructorCohortView cohortId={1} />);
      fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
      await waitFor(() => expect(revokeMutate).toHaveBeenCalledTimes(1));
      expect(revokeMutate).toHaveBeenCalledWith({ linkId: 9 });
    });
  });

  describe("course list management", () => {
    beforeEach(() => {
      useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    });

    it("deletes an unscheduled item only after the confirm dialog", async () => {
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<InstructorCohortView cohortId={1} />);
      const section = within(
        screen.getByRole("heading", { name: "Course lessons" }).closest("section") as HTMLElement
      );
      // Two deletable rows (cancelled item 11, unscheduled item 12); the second is item 12.
      fireEvent.click(section.getAllByRole("button", { name: "Delete" })[1]);
      expect(deleteLessonMutate).not.toHaveBeenCalled();
      confirmSpy.mockReturnValue(true);
      fireEvent.click(section.getAllByRole("button", { name: "Delete" })[1]);
      await waitFor(() => expect(deleteLessonMutate).toHaveBeenCalledWith({ lessonId: 12 }));
      confirmSpy.mockRestore();
    });

    it("moves a movable item earlier; a scheduled neighbour blocks moving across it", async () => {
      render(<InstructorCohortView cohortId={1} />);
      // Item 11 sits under scheduled item 10: it cannot move up across it.
      expect(
        (screen.getByRole("button", { name: "Move Direct Claude Code earlier" }) as HTMLButtonElement)
          .disabled
      ).toBe(true);
      // A delivered (HELD) row is an anchor too: no edit, no delete, no moves -
      // it renders no action controls at all, so there is nothing to press.
      expect(screen.queryByRole("button", { name: "Move Capstone review earlier" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Move Capstone review later" })).toBeNull();
      const capstoneRow = screen.getByText("Basic Phase 4. Capstone review").closest("div") as HTMLElement;
      expect(within(capstoneRow).queryAllByRole("button")).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: "Move Review the gold set earlier" }));
      // The payload covers every item of the phase exactly once, HELD included.
      await waitFor(() =>
        expect(reorderMutate).toHaveBeenCalledWith({
          cohortId: 1,
          phase: "BASIC",
          lessonIds: [10, 12, 11, 13],
        })
      );
    });

    it("offers to open a closed phase only, and opens it after the confirm dialog", async () => {
      openPhaseMutate.mockClear();
      const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<InstructorCohortView cohortId={1} />);
      // The fixture opens BASIC only: Advanced gets the Open control, Basic does not.
      const openButton = screen.getByRole("button", { name: "Open Advanced Phase" });
      expect(screen.queryByRole("button", { name: "Open Basic Phase" })).toBeNull();
      fireEvent.click(openButton);
      expect(openPhaseMutate).not.toHaveBeenCalled();
      confirmSpy.mockReturnValue(true);
      fireEvent.click(openButton);
      await waitFor(() => expect(openPhaseMutate).toHaveBeenCalledWith({ cohortId: 1, phase: "ADVANCED" }));
      confirmSpy.mockRestore();
    });

    it("names the real session in the proposal preview, not a bare lesson id", async () => {
      proposeMutate.mockResolvedValue({
        revision: 1,
        proposalHash: "h1",
        proposal: [{ lessonId: 12, date: "2027-01-05", startMin: 600, endMin: 660 }],
      });
      render(<InstructorCohortView cohortId={1} />);
      fireEvent.click(screen.getByRole("button", { name: "Propose schedule" }));
      await waitFor(() => expect(screen.getByText("Basic Phase 3. Review the gold set")).toBeTruthy());
      expect(screen.queryByText("Lesson 12")).toBeNull();
    });
  });
});
