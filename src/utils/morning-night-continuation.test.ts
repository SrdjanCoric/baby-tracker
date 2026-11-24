import { describe, expect, it } from "vitest";
import { isAutomaticNightContinuation, startsInMorningWindow } from "./sleepPredictions";

// Day starts at 07:00, so the morning window opens at 03:57.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);
const sleep = (
  start: Date,
  end: Date,
  morningClassification: "automatic" | "confirmed_first_nap" = "automatic"
) => ({
  startedAt: start.toISOString(),
  endedAt: end.toISOString(),
  morningClassification,
  morningClassificationVersion: 1,
});

describe("startsInMorningWindow", () => {
  it("covers the 183 minutes before day start", () => {
    expect(startsInMorningWindow(at(27, 3, 57), 7)).toBe(true);
    expect(startsInMorningWindow(at(27, 6, 59), 7)).toBe(true);
    expect(startsInMorningWindow(at(27, 3, 56), 7)).toBe(false);
    expect(startsInMorningWindow(at(27, 7, 0), 7)).toBe(false);
  });

  it("covers a window that begins before midnight", () => {
    expect(startsInMorningWindow(at(27, 23, 30), 2)).toBe(true);
  });
});

describe("isAutomaticNightContinuation", () => {
  const night = sleep(at(26, 20, 0), at(27, 5, 30));

  it("is true for a resettle soon after the night ended", () => {
    expect(
      isAutomaticNightContinuation([night], { startedAt: at(27, 5, 40), endedAt: at(27, 8, 30) }, 7, 25)
    ).toBe(true);
  });

  it("is false when the baby was awake longer than the continuation time", () => {
    expect(
      isAutomaticNightContinuation([night], { startedAt: at(27, 6, 10), endedAt: at(27, 8, 30) }, 7, 25)
    ).toBe(false);
  });

  it("is false after a confirmed first nap that morning", () => {
    const earlyNight = sleep(at(26, 20, 0), at(27, 4, 0));
    const firstNap = sleep(at(27, 4, 30), at(27, 5, 15), "confirmed_first_nap");
    expect(
      isAutomaticNightContinuation(
        [earlyNight, firstNap],
        { startedAt: at(27, 5, 30), endedAt: at(27, 6, 30) },
        7,
        25
      )
    ).toBe(false);
  });

  it("is false for a sleep that starts at or after day start", () => {
    expect(
      isAutomaticNightContinuation([night], { startedAt: at(27, 7, 5), endedAt: at(27, 8, 0) }, 7, 25)
    ).toBe(false);
  });
});
