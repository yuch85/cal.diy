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
    provisional: false,
    myMarks: { BASIC: [{ date: "2027-01-05", slot: "AM" }], ADVANCED: [] },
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
    const pressed = await screen.findAllByRole("button", { name: "Available" });
    expect(pressed.length).toBe(1);
    expect(pressed[0].getAttribute("aria-pressed")).toBe("true");
    // Toggle an unmarked cell on and save: the exact mark set goes to the API.
    const row = screen.getByText("Tue, 5 Jan").parentElement!;
    const cells = Array.from(row.querySelectorAll("button"));
    fireEvent.click(cells[1]); // Jan 5 PM
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() =>
      expect(setAvailabilityMutate).toHaveBeenCalledWith({
        phase: "BASIC",
        marks: expect.arrayContaining([
          { date: "2027-01-05", slot: "AM" },
          { date: "2027-01-05", slot: "PM" },
        ]),
      })
    );
  });
});

describe("ParticipantJoinView", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("says plainly when the provisional window was cut by the end of the holiday list", () => {
    const cut = {
      ...dashboardData,
      marking: {
        ...dashboardData.marking,
        datesByPhase: { BASIC: ["2027-12-30", "2027-12-31"], ADVANCED: [] },
        provisional: { BASIC: true, ADVANCED: true },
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
        holidayListEndsAt: "2027-12-31",
      },
    };
    useQuery.mockReturnValue({ isPending: false, data: empty, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    expect(screen.getByText(/No dates to show up to 2027-12-31/)).toBeTruthy();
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

  it("toggles a mark and saves the full mark set for the phase", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<ParticipantJoinView token="tok" />);
    // 2027-01-05 AM starts marked (from myMarks); toggle PM on 2027-01-05 on.
    const rows = screen.getAllByRole("button", { name: "-" });
    fireEvent.click(rows[0]); // first unmarked slot = 2027-01-05 PM
    fireEvent.click(screen.getByRole("button", { name: "Save availability" }));
    await waitFor(() => expect(setAvailabilityMutate).toHaveBeenCalled());
    expect(setAvailabilityMutate).toHaveBeenCalledWith({
      phase: "BASIC",
      marks: expect.arrayContaining([
        { date: "2027-01-05", slot: "AM" },
        { date: "2027-01-05", slot: "PM" },
      ]),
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
    await waitFor(() =>
      expect(setEmailMutate).toHaveBeenCalledWith({ email: "alice@example.com" })
    );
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
