import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useQuery = vi.fn();
const mutateAsync = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("app/_trpc/trpc", () => ({
  trpc: {
    viewer: {
      course: {
        cohorts: {
          listMine: { useQuery: () => useQuery() },
          create: { useMutation: () => ({ mutateAsync, isPending: false }) },
        },
      },
    },
  },
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import CourseIndexView from "./CourseIndexView";

describe("CourseIndexView", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("links instructor cohorts to the console and gives no link for students", () => {
    useQuery.mockReturnValue({
      isPending: false,
      error: null,
      data: [
        { cohortId: 3, name: "Angel Academy Jan 2027", timezone: "Asia/Singapore", role: "INSTRUCTOR", openPhases: ["BASIC"] },
        { cohortId: 4, name: "Other cohort", timezone: "Asia/Singapore", role: "STUDENT", openPhases: [] },
      ],
    });
    render(<CourseIndexView />);
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/course/cohorts/3", "/course/cohorts/3"]);
    expect(screen.getByText("Other cohort").closest("a")).toBeNull();
    expect(screen.getByText(/No phase open yet/)).toBeTruthy();
    expect(screen.getByText(/Open: Basic/)).toBeTruthy();
  });

  it("shows loading, empty and error states", () => {
    useQuery.mockReturnValue({ isPending: true, error: null, data: undefined });
    render(<CourseIndexView />);
    expect(screen.getByText(/Loading cohorts/)).toBeTruthy();
    cleanup();
    useQuery.mockReturnValue({ isPending: false, error: null, data: [] });
    render(<CourseIndexView />);
    expect(screen.getByText(/not in any cohort yet/)).toBeTruthy();
    cleanup();
    useQuery.mockReturnValue({ isPending: false, error: new Error("x"), data: undefined });
    render(<CourseIndexView />);
    expect(screen.getByText(/Could not load/)).toBeTruthy();
  });

  it("creates a cohort from the typed name with the default Singapore timezone, then opens it", async () => {
    useQuery.mockReturnValue({ isPending: false, error: null, data: [] });
    mutateAsync.mockResolvedValue({ id: 9 });
    render(<CourseIndexView />);
    const button = screen.getByRole("button", { name: "Create cohort" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true); // no name typed: nothing is invented
    expect((screen.getByLabelText("Timezone") as HTMLInputElement).value).toBe("Asia/Singapore");
    fireEvent.change(screen.getByLabelText("Cohort name"), { target: { value: "  Test cohort  " } });
    fireEvent.click(button);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/course/cohorts/9"));
    expect(mutateAsync).toHaveBeenCalledWith({ name: "Test cohort", timezone: "Asia/Singapore" });
  });

  it("shows the server error and does not navigate when creation fails", async () => {
    useQuery.mockReturnValue({ isPending: false, error: null, data: [] });
    mutateAsync.mockRejectedValue(new Error("Unknown timezone: Mars/Base"));
    render(<CourseIndexView />);
    fireEvent.change(screen.getByLabelText("Cohort name"), { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: "Create cohort" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Unknown timezone"));
    expect(push).not.toHaveBeenCalled();
  });

  it("offers the form next to existing cohorts too", () => {
    useQuery.mockReturnValue({
      isPending: false,
      error: null,
      data: [{ cohortId: 3, name: "A", timezone: "Asia/Singapore", role: "INSTRUCTOR", openPhases: [] }],
    });
    render(<CourseIndexView />);
    expect(screen.getByRole("form", { name: "New cohort" })).toBeTruthy();
  });
});
