import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useQuery = vi.fn();
const setAvailabilityMutate = vi.fn();
const respondMutate = vi.fn();
const setEmailMutate = vi.fn();
const confirmEmailMutate = vi.fn();

vi.mock("./participantApi", () => ({
  useParticipantApi: () => ({
    dashboard: useQuery(),
    setAvailability: { mutateAsync: setAvailabilityMutate, isPending: false, error: null },
    respondToProposal: { mutateAsync: respondMutate, isPending: false, error: null },
    setEmail: { mutateAsync: setEmailMutate, isPending: false, error: null },
    confirmEmail: { mutateAsync: confirmEmailMutate, isPending: false, error: null },
  }),
}));

import ParticipantJoinView from "./ParticipantJoinView";

const dashboardData = {
  cohortId: 1,
  cohortName: "Angel Academy Jan 2027",
  timezone: "Asia/Singapore",
  profile: { displayName: "Alice", email: null as string | null, emailConfirmed: false },
  marking: {
    datesByPhase: { BASIC: ["2027-01-05", "2027-01-06"], ADVANCED: [] },
    provisional: { BASIC: false, ADVANCED: false },
    myMarks: [{ date: "2027-01-05", slot: "AM" }],
    lockedMarks: [],
    eligibleDates: [
      { date: "2027-01-05", phases: ["BASIC"], editable: true },
      { date: "2027-01-06", phases: ["BASIC"], editable: true },
    ],
  },
  attention: [
    { phase: "BASIC", state: "NEEDS_AVAILABILITY", roundRevision: 2, open: true, cancelledNotReplaced: 1 },
    { phase: "ADVANCED", state: "PHASE_NOT_OPEN", roundRevision: 1, open: false, cancelledNotReplaced: 0 },
  ],
  scheduled: [
    {
      lessonId: 10,
      phase: "BASIC",
      position: 1,
      title: "Decompose a legal workflow",
      state: "HELD",
      date: "2027-01-05",
      startTime: "10:00",
      endTime: "11:30",
    },
    {
      lessonId: 11,
      phase: "BASIC",
      position: 2,
      title: "Direct Claude Code",
      state: "CANCELLED",
      date: "2027-01-06",
      startTime: "10:00",
      endTime: "11:30",
    },
  ],
  unscheduled: [],
  proposals: [
    {
      proposalId: 5,
      phase: "BASIC",
      date: "2027-01-07",
      startTime: "13:00",
      endTime: "14:30",
      proposedByName: "Sarah",
      myResponse: null,
    },
  ],
};

describe("mount + interaction proof", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("applies server marks on mount (useEffect) and toggles+saves a cell", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    // Mount effect: the stored Jan 5 AM mark renders as pressed.
    const am = await screen.findByRole("button", { name: /^2027-01-05 morning/ });
    expect(am.getAttribute("aria-pressed")).toBe("true");
    // Toggle an unmarked cell on and save: the minimal change goes to the API.
    const pm = screen.getByRole("button", { name: /^2027-01-05 afternoon/ });
    expect(pm.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(pm);
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() =>
      expect(setAvailabilityMutate).toHaveBeenCalledWith({
        changes: [{ date: "2027-01-05", slot: "PM", op: "add" }],
      })
    );
  });
});

describe("ParticipantJoinView", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows marks in a terminal phase checked and read-only", async () => {
    const terminal = {
      ...dashboardData,
      marking: {
        ...dashboardData.marking,
        myMarks: [{ date: "2027-01-05", slot: "AM" }],
        eligibleDates: [{ date: "2027-01-05", phases: ["BASIC"], editable: false }],
        lockedMarks: ["2027-01-05#AM"],
      },
      attention: [{ ...dashboardData.attention[0], open: true }],
    };
    useQuery.mockReturnValue({ isPending: false, data: terminal, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    const am = await screen.findByRole("button", { name: /2027-01-05 morning.*confirmed and read-only/ });
    expect(am.getAttribute("aria-pressed")).toBe("true");
    expect(am).toBeDisabled();
    expect(screen.getByText("Confirmed")).toBeTruthy();
  });

  it("says plainly when the provisional window was cut by the end of the holiday list", () => {
    const cut = {
      ...dashboardData,
      marking: {
        ...dashboardData.marking,
        datesByPhase: { BASIC: ["2027-12-30", "2027-12-31"], ADVANCED: [] },
        provisional: { BASIC: true, ADVANCED: true },
        eligibleDates: [
          { date: "2027-12-30", phases: ["BASIC"], editable: true },
          { date: "2027-12-31", phases: ["BASIC"], editable: true },
        ],
        holidayListEndsAt: "2027-12-31",
      },
    };
    useQuery.mockReturnValue({ isPending: false, data: cut, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    expect(screen.getByRole("note").textContent).toMatch(/Dates after 2027-12-31 are not shown/);
  });

  it("an empty cut window explains why instead of looking complete", () => {
    const empty = {
      ...dashboardData,
      marking: {
        ...dashboardData.marking,
        datesByPhase: { BASIC: [], ADVANCED: [] },
        provisional: { BASIC: true, ADVANCED: true },
        eligibleDates: [],
        holidayListEndsAt: "2027-12-31",
      },
    };
    useQuery.mockReturnValue({ isPending: false, data: empty, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    expect(screen.getByRole("note").textContent).toMatch(/Dates after 2027-12-31 are not shown/);
    expect(screen.queryByText(/No dates offered for this phase yet/)).toBeNull();
  });

  it("shows loading then the invalid-link state", () => {
    useQuery.mockReturnValue({ isPending: true, data: undefined, error: null });
    const { unmount } = render(<ParticipantJoinView token="tok" />);
    expect(screen.getByText(/Loading your course calendar/)).toBeTruthy();
    unmount();
    useQuery.mockReturnValue({ isPending: false, data: undefined, error: new Error("UNAUTHORIZED") });
    render(<ParticipantJoinView token="tok" />);
    expect(screen.getByText(/invalid or has expired/)).toBeTruthy();
  });

  it("renders true session statuses (held and cancelled are never shown as confirmed)", () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    expect(screen.getByText("Held")).toBeTruthy();
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.queryByText("Confirmed")).toBeNull();
    expect(screen.getByText(/was cancelled and has not been rescheduled/)).toBeTruthy();
  });

  it("toggles one mark and saves only its change", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    // 2027-01-05 AM starts marked (from myMarks); toggle PM on 2027-01-05 on.
    fireEvent.click(screen.getByRole("button", { name: /^2027-01-05 afternoon/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() => expect(setAvailabilityMutate).toHaveBeenCalled());
    expect(setAvailabilityMutate).toHaveBeenCalledWith({
      changes: [{ date: "2027-01-05", slot: "PM", op: "add" }],
    });
  });

  it("answers a custom-time proposal", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    fireEvent.click(screen.getByRole("button", { name: "Works for me" }));
    await waitFor(() => expect(respondMutate).toHaveBeenCalledWith({ proposalId: 5, available: true }));
  });

  it("saves the participant's own email from the details card", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    const input = screen.getByPlaceholderText("you@example.com");
    fireEvent.change(input, { target: { value: "alice@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save email" }));
    await waitFor(() => expect(setEmailMutate).toHaveBeenCalledWith({ email: "alice@example.com" }));
    // No confirmation button while no address is saved.
    expect(screen.queryByRole("button", { name: "This address is correct" })).toBeNull();
  });

  it("shows the confirm action for a saved unconfirmed address, and the confirmed tag once confirmed", async () => {
    const unconfirmed = {
      ...dashboardData,
      profile: { displayName: "Alice", email: "alice@example.com", emailConfirmed: false },
    };
    useQuery.mockReturnValue({ isPending: false, data: unconfirmed, error: null, refetch: vi.fn() });
    const { unmount } = render(<ParticipantJoinView token="tok" />);
    fireEvent.click(screen.getByRole("button", { name: "This address is correct" }));
    await waitFor(() => expect(confirmEmailMutate).toHaveBeenCalledWith({ email: "alice@example.com" }));
    unmount();
    const confirmed = {
      ...dashboardData,
      profile: { displayName: "Alice", email: "alice@example.com", emailConfirmed: true },
    };
    useQuery.mockReturnValue({ isPending: false, data: confirmed, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    expect(screen.getByText("Email confirmed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "This address is correct" })).toBeNull();
  });

  it("links to the calendar file only when sessions exist", () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    const { unmount } = render(<ParticipantJoinView token="tok/1" />);
    const link = screen.getByRole("link", { name: "Add to your calendar (.ics)" });
    expect(link.getAttribute("href")).toBe("/course/join/tok%2F1/calendar.ics");
    unmount();
    useQuery.mockReturnValue({
      isPending: false,
      data: { ...dashboardData, scheduled: [] },
      error: null,
      refetch: vi.fn(),
    });
    render(<ParticipantJoinView token="tok" />);
    expect(screen.queryByRole("link", { name: "Add to your calendar (.ics)" })).toBeNull();
  });
});
