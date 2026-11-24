import { describe, expect, it } from "vitest";
import { findLastSleepForAwakeTime } from "./sleep-intervals";

const at = (hour: number, minute: number) =>
  new Date(2026, 10, 27, hour, minute).toISOString();

describe("findLastSleepForAwakeTime", () => {
  it("skips a finished sleep shorter than five minutes", () => {
    const nap = { id: "nap", startedAt: at(12, 0), endedAt: at(13, 30) };
    const doze = { id: "doze", startedAt: at(14, 0), endedAt: at(14, 3) };

    expect(findLastSleepForAwakeTime([nap, doze])).toBe(nap);
  });

  it("counts from a sleep of five minutes or more", () => {
    const nap = { id: "nap", startedAt: at(12, 0), endedAt: at(13, 30) };
    const short = { id: "short", startedAt: at(14, 0), endedAt: at(14, 5) };

    expect(findLastSleepForAwakeTime([nap, short])).toBe(short);
  });

  it("returns a sleep that has not ended, and null when there is none", () => {
    const running = { id: "running", startedAt: at(15, 0) };

    expect(findLastSleepForAwakeTime([running])).toBe(running);
    expect(findLastSleepForAwakeTime([])).toBeNull();
    expect(
      findLastSleepForAwakeTime([{ startedAt: at(14, 0), endedAt: at(14, 3) }])
    ).toBeNull();
  });

  it("skips a sleep under fifteen minutes that starts in the bedtime zone", () => {
    const nap = { id: "nap", startedAt: at(15, 0), endedAt: at(16, 30) };
    const doze = { id: "doze", startedAt: at(19, 40), endedAt: at(19, 50) };

    // Bedtime zone opens at 19:30.
    expect(findLastSleepForAwakeTime([nap, doze], 19.5)).toBe(nap);
  });

  it("counts a ten-minute sleep outside the bedtime zone", () => {
    const nap = { id: "nap", startedAt: at(12, 0), endedAt: at(13, 30) };
    const doze = { id: "doze", startedAt: at(15, 0), endedAt: at(15, 10) };

    expect(findLastSleepForAwakeTime([nap, doze], 19.5)).toBe(doze);
  });

  it("counts a fifteen-minute sleep in the bedtime zone", () => {
    const doze = { id: "doze", startedAt: at(19, 40), endedAt: at(19, 55) };

    expect(findLastSleepForAwakeTime([doze], 19.5)).toBe(doze);
  });
});
