import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useQuery = vi.fn();
const setOfferedMutate = vi.fn();
const proposeMutate = vi.fn();
const confirmMutate = vi.fn();
const statusMutate = vi.fn();
const rescheduleMutate = vi.fn();

vi.mock("app/_trpc/trpc", () => ({
  trpc: {
    viewer: {
      course: {
        cohorts: {
          myDashboard: { useQuery: (...args: unknown[]) => useQuery(...args) },
          setOfferedDates: { useMutation: () => ({ mutateAsync: setOfferedMutate, isPending: false }) },
        },
        rounds: {
          proposeSchedule: { useMutation: () => ({ mutateAsync: proposeMutate, isPending: false }) },
          confirmSchedule: { useMutation: () => ({ mutateAsync: confirmMutate, isPending: false }) },
          requestReschedule: { useMutation: () => ({ mutateAsync: rescheduleMutate, isPending: false }) },
        },
        lessons: {
          setAssignmentStatus: { useMutation: () => ({ mutateAsync: statusMutate, isPending: false }) },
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
      title: "Direct Claude Code",
      state: "CANCELLED",
      date: "2027-01-06",
      startTime: "10:00",
      endTime: "11:30",
    },
  ],
  unscheduled: [],
  proposals: [],
};

describe("InstructorCohortView", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("flags the cancelled-not-replaced lesson and restores it explicitly", async () => {
    useQuery.mockReturnValue({ isPending: false, data: dashboardData, error: null, refetch: vi.fn() });
    render(<InstructorCohortView cohortId={1} />);
    expect(screen.getByText(/cancelled session is not yet replaced/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(statusMutate).toHaveBeenCalledWith({ lessonId: 11, status: "SCHEDULED" }));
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
      expect(setOfferedMutate).toHaveBeenCalledWith({ cohortId: 1, phase: "BASIC", dates: ["2027-01-05", "2027-01-06"] })
    );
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
});
