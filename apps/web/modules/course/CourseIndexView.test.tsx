import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useQuery = vi.fn();
vi.mock("app/_trpc/trpc", () => ({
  trpc: { viewer: { course: { cohorts: { listMine: { useQuery: () => useQuery() } } } } },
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
});
