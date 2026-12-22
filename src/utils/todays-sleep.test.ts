import { afterEach, describe, expect, it } from "vitest";
import type { StoredSleepEntry } from "@/services/sleep-storage";
import { buildDayViewData, getSleepDate } from "./sleep-patterns";
import { calculateTodaysSleepMinutes } from "./todays-sleep";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 6, day, hour, minute);

function sleep(startedAt: Date, endedAt?: Date): StoredSleepEntry {
  return {
    id: `${startedAt.getTime()}-${endedAt?.getTime()}`,
    babyId: "baby-1",
    type: "nap",
    startedAt: startedAt.toISOString(),
    endedAt: endedAt?.toISOString(),
    createdAt: startedAt.toISOString(),
    updatedAt: startedAt.toISOString(),
  };
}

function today(
  sleeps: StoredSleepEntry[],
  now: Date,
  options: Partial<Parameters<typeof calculateTodaysSleepMinutes>[0]> = {}
) {
  return calculateTodaysSleepMinutes({
    sleeps,
    timer: null,
    babyId: "baby-1",
    wakeWindowConfig: { dayStartHour: 6, dayEndHour: 19 },
    now,
    ...options,
  });
}

const running = (startTime: Date, pausedAt?: Date) => ({
  isRunning: true,
  startTime,
  totalPausedMs: 0,
  isPaused: Boolean(pausedAt),
  pausedAt,
});

describe("calculateTodaysSleepMinutes", () => {
  it("counts a sleep inside another and a chain of overlaps once, in any order", () => {
    const sleeps = [
      sleep(at(15, 11), at(15, 12)),
      sleep(at(15, 9), at(15, 11, 30)),
      sleep(at(15, 9, 30), at(15, 10)),
    ];

    expect(today(sleeps, at(15, 15))).toBe(180);
    expect(today([...sleeps].reverse(), at(15, 15))).toBe(180);
  });

  it("does not join sleeps that only touch or have a gap", () => {
    const sleeps = [
      sleep(at(15, 9), at(15, 10)),
      sleep(at(15, 10), at(15, 11)),
      sleep(at(15, 11, 10), at(15, 11, 40)),
    ];

    expect(today(sleeps, at(15, 15))).toBe(150);
  });

  it("starts the day at the baby's own day start, 06:00 when none is set", () => {
    const night = [sleep(at(14, 20), at(15, 9))];

    expect(today(night, at(15, 12))).toBe(180);
    expect(today(night, at(15, 12), { wakeWindowConfig: { dayStartHour: 8 } })).toBe(60);
    expect(today(night, at(15, 12), { wakeWindowConfig: null })).toBe(180);
    expect(today(night, at(15, 12), { wakeWindowConfig: { dayStartHour: 0 } })).toBe(540);
  });

  it("switches to the new sleep day exactly at the day start", () => {
    const night = [sleep(at(14, 20), at(15, 5))];

    expect(today(night, at(15, 5, 59))).toBe(540);
    expect(today(night, at(15, 6))).toBe(0);
  });

  it("counts a running sleep only once where it overlaps a finished one", () => {
    const finished = [sleep(at(15, 13), at(15, 14, 30))];

    expect(today(finished, at(15, 15), { timer: running(at(15, 14)) })).toBe(120);
    expect(today(finished, at(15, 15), { timer: running(at(15, 12)) })).toBe(180);
  });

  it("counts a paused sleep up to its pause, and nothing if it paused before the day start", () => {
    const now = at(15, 15);

    expect(today([], now, { timer: running(at(15, 13), at(15, 13, 40)) })).toBe(40);
    expect(today([], now, { timer: running(at(15, 4), at(15, 5)) })).toBe(0);
  });

  it("counts a saved sleep that has no end up to now, like its bar in the Day view", () => {
    const now = at(15, 15);
    const sleeps = [sleep(at(15, 13)), sleep(at(15, 14), at(15, 14, 30))];
    const dayView = buildDayViewData(sleeps, getSleepDate(now, 6), 60, now, 6);

    expect(today(sleeps, now)).toBe(120);
    expect(dayView.totalSleepSeconds).toBe(120 * 60);
  });

  it("ignores a sleep that ends before it starts and a timer that is not running", () => {
    expect(today([sleep(at(15, 10), at(15, 9))], at(15, 15))).toBe(0);
    expect(
      today([], at(15, 15), { timer: { ...running(at(15, 13)), isRunning: false } })
    ).toBe(0);
  });
});

describe("today's sleep when the clocks change", () => {
  const originalZone = process.env.TZ;

  afterEach(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  // The clocks move at 02:00 in New York on 8 March and 1 November 2026.
  it.each([
    { name: "forward", month: 2, day: 8, nightMinutes: 9 * 60 },
    { name: "back", month: 10, day: 1, nightMinutes: 11 * 60 },
  ])("counts the real hours of a night when clocks go $name", ({ month, day, nightMinutes }) => {
    process.env.TZ = "America/New_York";
    const night = [
      sleep(new Date(2026, month, day - 1, 20), new Date(2026, month, day, 6)),
    ];

    expect(today(night, new Date(2026, month, day, 5, 59))).toBe(nightMinutes);
    expect(today(night, new Date(2026, month, day, 6))).toBe(0);
  });

  it("starts the previous day at the right hour when today's day start is skipped", () => {
    process.env.TZ = "America/New_York";
    const early = [sleep(new Date(2026, 2, 7, 1), new Date(2026, 2, 7, 4))];

    // Day start 02:00, now 01:30 on the day 02:00 does not exist.
    expect(
      today(early, new Date(2026, 2, 8, 1, 30), { wakeWindowConfig: { dayStartHour: 2 } })
    ).toBe(120);
  });
});
