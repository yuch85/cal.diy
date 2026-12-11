import { describe, expect, it } from "vitest";
import { buildDateAvailability } from "./commonAvailability";

describe("buildDateAvailability", () => {
  it("lists each marked participant by slot and finds common time across instructor and students only", () => {
    const result = buildDateAvailability(["2027-01-05"], {
      participants: [
        {
          membershipId: 1,
          displayName: "Teo",
          role: "INSTRUCTOR",
          marks: [{ date: "2027-01-05", slot: "AM" }],
        },
        {
          membershipId: 2,
          displayName: "Alice",
          role: "STUDENT",
          marks: [{ date: "2027-01-05", slot: "AM" }],
        },
        {
          membershipId: 3,
          displayName: "Bob",
          role: "OBSERVER",
          marks: [{ date: "2027-01-05", slot: "PM" }],
        },
      ],
    });
    expect(result).toEqual([{ date: "2027-01-05", AM: ["Teo", "Alice"], PM: ["Bob"], common: ["AM"] }]);
  });

  it("shows no common slots when the compulsory set is incomplete or empty", () => {
    expect(
      buildDateAvailability(["2027-01-05"], {
        participants: [
          {
            membershipId: 1,
            displayName: "Teo",
            role: "INSTRUCTOR",
            marks: [{ date: "2027-01-05", slot: "AM" }],
          },
          { membershipId: 2, displayName: "Alice", role: "STUDENT", marks: [] },
        ],
      })[0].common
    ).toEqual([]);
    expect(
      buildDateAvailability(["2027-01-05"], {
        participants: [
          {
            membershipId: 3,
            displayName: "Bob",
            role: "OBSERVER",
            marks: [{ date: "2027-01-05", slot: "AM" }],
          },
        ],
      })[0].common
    ).toEqual([]);
  });
});
