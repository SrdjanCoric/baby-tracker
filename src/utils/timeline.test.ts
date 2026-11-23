import { describe, it, expect } from "vitest";
import {
  calculateDailySummary,
  type TimelineDataByDate,
} from "./timeline";
import { buildDayViewData } from "./sleep-patterns";
import { buildOngoingSleepEntry } from "./ongoing-sleep";
import type { StoredSleepEntry } from "@/services/sleep-storage";

function localISO(year: number, month: number, day: number, hour: number, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute, 0).toISOString();
}

function makeSleep(
  id: string,
  startedAt: string,
  endedAt: string,
  type: "nap" | "night" = "nap"
): StoredSleepEntry {
  return {
    id,
    babyId: "baby1",
    type,
    startedAt,
    endedAt,
    durationSeconds: Math.floor(
      (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000
    ),
    createdAt: startedAt,
    updatedAt: endedAt,
  };
}

function dataWith(sleeps: StoredSleepEntry[]): TimelineDataByDate {
  return { feedings: [], sleeps, diapers: [], pumpings: [], growths: [], tummyTimes: [] };
}

const DAY = new Date(2026, 6, 15);

function dayViewMinutes(
  sleeps: StoredSleepEntry[],
  date: Date = DAY,
  dayStartHour = 6,
  dayEndHour = 19
): number {
  const view = buildDayViewData(sleeps, date, 60, new Date(), dayStartHour, "en", dayEndHour);
  return Math.round(view.totalSleepSeconds / 60);
}

describe("calculateDailySummary sleep totals", () => {
  it("counts overlapping sleeps once, matching the day view total", () => {
    const sleeps = [
      makeSleep("a", localISO(2026, 7, 15, 10, 0), localISO(2026, 7, 15, 11, 30)),
      makeSleep("b", localISO(2026, 7, 15, 10, 5), localISO(2026, 7, 15, 11, 35)),
    ];

    const summary = calculateDailySummary(DAY, dataWith(sleeps));

    expect(summary.sleepMinutes).toBe(95);
    expect(summary.sleepMinutes).toBe(dayViewMinutes(sleeps));
    expect(summary.napCount).toBe(1);
    expect(summary.nightSleepCount).toBe(0);
  });

  it("counts a duplicated entry once", () => {
    const start = localISO(2026, 7, 15, 13, 0);
    const end = localISO(2026, 7, 15, 14, 0);
    const sleeps = [makeSleep("a", start, end), makeSleep("b", start, end)];

    const summary = calculateDailySummary(DAY, dataWith(sleeps));

    expect(summary.sleepMinutes).toBe(60);
    expect(summary.sleepMinutes).toBe(dayViewMinutes(sleeps));
    expect(summary.napCount).toBe(1);
  });

  it("keeps non-overlapping sleeps separate", () => {
    const sleeps = [
      makeSleep("a", localISO(2026, 7, 15, 9, 0), localISO(2026, 7, 15, 10, 0)),
      makeSleep("b", localISO(2026, 7, 15, 13, 0), localISO(2026, 7, 15, 14, 30)),
    ];

    const summary = calculateDailySummary(DAY, dataWith(sleeps));

    expect(summary.sleepMinutes).toBe(150);
    expect(summary.sleepMinutes).toBe(dayViewMinutes(sleeps));
    expect(summary.napCount).toBe(2);
  });

  it("keeps adjacent entries that split a night as separate sleeps", () => {
    const sleeps = [
      makeSleep("a", localISO(2026, 7, 15, 20, 0), localISO(2026, 7, 15, 23, 0), "night"),
      makeSleep("b", localISO(2026, 7, 15, 23, 0), localISO(2026, 7, 16, 2, 0), "night"),
    ];

    const summary = calculateDailySummary(DAY, dataWith(sleeps));

    expect(summary.sleepMinutes).toBe(360);
    expect(summary.sleepMinutes).toBe(dayViewMinutes(sleeps));
    expect(summary.nightSleepCount).toBe(2);
    expect(summary.napCount).toBe(0);
  });

  it("counts the morning tail of a sleep that started the evening before", () => {
    const sleeps = [
      makeSleep("a", localISO(2026, 7, 14, 22, 0), localISO(2026, 7, 15, 7, 0), "night"),
      makeSleep("far", localISO(2026, 6, 10, 10, 0), localISO(2026, 6, 10, 12, 0)),
    ];

    const summary = calculateDailySummary(DAY, dataWith(sleeps));

    expect(summary.sleepMinutes).toBe(60);
    expect(summary.sleepMinutes).toBe(dayViewMinutes(sleeps));
    expect(summary.napCount).toBe(0);
    expect(summary.nightSleepCount).toBe(1);
  });

  it("attributes only the current-day portion of a sleep crossing the day start", () => {
    const sleeps = [
      makeSleep("a", localISO(2026, 7, 15, 22, 0), localISO(2026, 7, 16, 7, 0), "night"),
    ];

    const summary = calculateDailySummary(DAY, dataWith(sleeps));

    expect(summary.sleepMinutes).toBe(480);
    expect(summary.sleepMinutes).toBe(dayViewMinutes(sleeps));
  });
});

describe("calculateDailySummary running sleep", () => {
  it("totals a resumed running sleep with its counted pause, matching the day view", () => {
    const now = new Date(2026, 6, 15, 11, 0, 0);
    const ongoing = buildOngoingSleepEntry({
      timer: {
        isRunning: true,
        startTime: new Date(2026, 6, 15, 10, 0, 0),
        totalPausedMs: 600_000,
      },
      babyId: "baby1",
      isCurrentBaby: true,
      now,
      dayStartHour: 6,
      dayEndHour: 19,
    })!;

    const summary = calculateDailySummary(DAY, dataWith([ongoing]));

    expect(summary.sleepMinutes).toBe(60);
    expect(summary.sleepMinutes).toBe(dayViewMinutes([ongoing]));
    expect(summary.napCount).toBe(1);
  });

  it("adds a running sleep to the completed sleeps of the same day", () => {
    const completed = makeSleep("a", localISO(2026, 7, 15, 8, 0), localISO(2026, 7, 15, 9, 0));
    const ongoing = buildOngoingSleepEntry({
      timer: {
        isRunning: true,
        startTime: new Date(2026, 6, 15, 13, 0, 0),
        totalPausedMs: 0,
      },
      babyId: "baby1",
      isCurrentBaby: true,
      now: new Date(2026, 6, 15, 13, 30, 0),
      dayStartHour: 6,
      dayEndHour: 19,
    })!;

    const summary = calculateDailySummary(DAY, dataWith([completed, ongoing]));

    expect(summary.sleepMinutes).toBe(90);
    expect(summary.sleepMinutes).toBe(dayViewMinutes([completed, ongoing]));
    expect(summary.napCount).toBe(2);
  });
});

describe("calculateDailySummary day boundary", () => {
  it("classifies an evening sleep by the configured dayEndHour", () => {
    const sleeps = [
      makeSleep("a", localISO(2026, 7, 15, 18, 0), localISO(2026, 7, 15, 18, 45), "nap"),
    ];

    const defaultBoundary = calculateDailySummary(DAY, dataWith(sleeps), 6, 19);
    const earlyBoundary = calculateDailySummary(DAY, dataWith(sleeps), 6, 17);

    expect(defaultBoundary.napCount).toBe(1);
    expect(defaultBoundary.nightSleepCount).toBe(0);
    expect(earlyBoundary.napCount).toBe(0);
    expect(earlyBoundary.nightSleepCount).toBe(1);
    expect(earlyBoundary.sleepMinutes).toBe(45);
    expect(earlyBoundary.sleepMinutes).toBe(dayViewMinutes(sleeps, DAY, 6, 17));
  });

  it("counts a sleep straddling the boundary once, classified as the statistics screens classify it", () => {
    const sleeps = [
      makeSleep("a", localISO(2026, 7, 15, 18, 0), localISO(2026, 7, 15, 20, 0), "nap"),
    ];

    const summary = calculateDailySummary(DAY, dataWith(sleeps), 6, 19);

    expect(summary.napCount + summary.nightSleepCount).toBe(1);
    expect(summary.napCount).toBe(1);
    expect(summary.sleepMinutes).toBe(120);
    expect(summary.sleepMinutes).toBe(dayViewMinutes(sleeps));
  });
});

describe("calculateDailySummary continued naps", () => {
  const nap = (id: string, start: [number, number], end: [number, number]) =>
    makeSleep(id, localISO(2026, 7, 15, start[0], start[1]), localISO(2026, 7, 15, end[0], end[1]));
  const summarize = (sleeps: StoredSleepEntry[], napContinuationMinutes?: number) =>
    calculateDailySummary(DAY, dataWith(sleeps), 7, 20, napContinuationMinutes);

  it.each([
    ["awake 10 min", [nap("a", [13, 0], [13, 40]), nap("b", [13, 50], [14, 30])], 1],
    ["awake exactly 25 min", [nap("a", [13, 0], [13, 40]), nap("b", [14, 5], [14, 30])], 1],
    ["awake 26 min", [nap("a", [13, 0], [13, 40]), nap("b", [14, 6], [14, 30])], 2],
    ["a chain of three", [nap("a", [9, 0], [9, 30]), nap("b", [9, 40], [10, 0]), nap("c", [10, 10], [10, 40])], 1],
    ["a lone 14 minute nap", [nap("a", [15, 0], [15, 14])], 0],
    ["a lone 15 minute nap", [nap("a", [15, 0], [15, 15])], 1],
  ])("counts %s", (_name, sleeps, expected) => {
    const summary = summarize(sleeps);
    const minutes = sleeps.reduce((sum, s) => sum + (s.durationSeconds ?? 0) / 60, 0);

    expect(summary.napCount).toBe(expected);
    expect(summary.sleepMinutes).toBe(minutes);
  });

  it("uses the nap continuation setting", () => {
    const sleeps = [nap("a", [13, 0], [13, 40]), nap("b", [13, 55], [14, 30])];

    expect(summarize(sleeps, 10).napCount).toBe(2);
    expect(summarize(sleeps, 15).napCount).toBe(1);
  });

  it("does not join a nap with a night sleep and counts nights as before", () => {
    const summary = summarize([
      nap("a", [19, 40], [19, 50]),
      makeSleep("n", localISO(2026, 7, 15, 20, 0), localISO(2026, 7, 16, 6, 0), "night"),
    ]);

    expect(summary.napCount).toBe(0);
    expect(summary.nightSleepCount).toBe(1);
  });

  it("keeps the sleep time for a day whose only sleep is a too-short nap", () => {
    const summary = summarize([nap("a", [15, 0], [15, 10])]);

    expect(summary.napCount).toBe(0);
    expect(summary.sleepMinutes).toBe(10);
  });
});
