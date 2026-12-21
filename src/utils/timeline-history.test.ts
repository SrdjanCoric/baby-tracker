import { describe, expect, it } from "vitest";
import { getEarliestTimelineHistoryDate } from "./timeline-history";

describe("getEarliestTimelineHistoryDate", () => {
  const now = new Date(2026, 0, 20, 15, 30);

  it("reads back to 90 days before the birth date", () => {
    expect(getEarliestTimelineHistoryDate("2025-01-01", now)).toEqual(new Date(2024, 9, 3));
  });

  it("accepts a birth date with a time part", () => {
    expect(getEarliestTimelineHistoryDate("2025-01-01T00:00:00.000Z", now)).toEqual(
      new Date(2024, 9, 3)
    );
  });

  it("reads back three years when the birth date is missing or unreadable", () => {
    const threeYearsBack = new Date(2023, 0, 20);
    expect(getEarliestTimelineHistoryDate(undefined, now)).toEqual(threeYearsBack);
    expect(getEarliestTimelineHistoryDate(null, now)).toEqual(threeYearsBack);
    expect(getEarliestTimelineHistoryDate("not a date", now)).toEqual(threeYearsBack);
  });
});
