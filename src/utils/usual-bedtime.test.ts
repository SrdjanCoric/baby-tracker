import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredSleepEntry } from "@/services/sleep-storage";
import { deriveSleepPredictionPresentation } from "./sleep-prediction-presentation";
import {
  computeSleepModel,
  getQualifyingDayCount,
  processSleepData,
  type ProcessedSleep,
} from "./sleepPredictions";

interface Span {
  startedAt: Date;
  endedAt: Date;
}

let year = 2026;
let month = 9; // October

/** Local time on a day of the current month; hours above 24 roll into the next day. */
function at(day: number, hour: number, minute = 0): Date {
  return new Date(year, month, day, hour, minute);
}

function span(startedAt: Date, endedAt: Date): Span {
  return { startedAt, endedAt };
}

function processed(spans: Span[]): ProcessedSleep[] {
  return spans.map((sleep) => ({
    ...sleep,
    durationMinutes: (sleep.endedAt.getTime() - sleep.startedAt.getTime()) / 60_000,
  }));
}

/** Two naps on the day, so it counts as a day to learn from. */
function naps(day: number): Span[] {
  return [span(at(day, 11), at(day, 12)), span(at(day, 15), at(day, 16))];
}

/** Bedtimes on consecutive days from firstDay, as [hour, minute], each ending at 08:00. */
function daysWithBedtimes(firstDay: number, bedtimes: [number, number][]): Span[] {
  return [
    span(at(firstDay - 1, 22), at(firstDay, 8)),
    ...bedtimes.flatMap(([hour, minute], i) => [
      ...naps(firstDay + i),
      span(at(firstDay + i, hour, minute), at(firstDay + i + 1, 8)),
    ]),
  ];
}

function usualBedtime(spans: Span[], dayStartHour = 6, dayEndHour = 19) {
  return computeSleepModel(processed(spans), dayStartHour, dayEndHour, 8)?.medianBedtimeStart;
}

describe("usual bedtime", () => {
  beforeEach(() => {
    year = 2026;
    month = 9;
  });

  it("treats bedtimes on both sides of midnight as close together", () => {
    const spans = daysWithBedtimes(10, [
      [23, 30],
      [24, 30],
      [23, 45],
      [24, 15],
    ]);

    expect(usualBedtime(spans)).toBe(24);
  });

  it("counts on from 24 when every bedtime is after midnight", () => {
    const spans = daysWithBedtimes(10, [
      [24, 15],
      [24, 30],
      [25, 0],
    ]);

    expect(usualBedtime(spans)).toBe(24.5);
  });

  it("gives the plain median for bedtimes before midnight", () => {
    const spans = daysWithBedtimes(10, [
      [19, 30],
      [20, 30],
      [19, 45],
      [23, 45],
      [20, 0],
    ]);

    expect(usualBedtime(spans)).toBe(20);
  });

  it.each([
    { name: "a long morning sleep", next: span(at(14, 3, 30), at(14, 8)) },
    { name: "a long nap the next day", next: span(at(14, 13), at(14, 15)) },
  ])("does not use $name as the bedtime after a broken evening", ({ next }) => {
    const spans = [
      ...daysWithBedtimes(10, [
        [20, 0],
        [20, 30],
        [21, 0],
      ]),
      ...naps(13),
      // No evening sleep reaches 90 minutes.
      span(at(13, 20), at(13, 21)),
      span(at(13, 22), at(13, 23)),
      span(at(14, 0, 30), at(14, 1, 30)),
      next,
    ];

    expect(usualBedtime(spans)).toBe(20.5);
  });

  it("leaves out the latest day while its night has not started", () => {
    const spans = [
      ...daysWithBedtimes(10, [
        [20, 0],
        [20, 30],
        [21, 0],
      ]),
      ...naps(13),
    ];

    expect(usualBedtime(spans)).toBe(20.5);
  });

  it("does not take a bedtime from the other side of a gap in the log", () => {
    const spans = [
      ...daysWithBedtimes(10, [
        [20, 0],
        [20, 30],
        [21, 0],
      ]),
      ...naps(13), // Nothing more is logged until the afternoon of the 16th.
      span(at(16, 13), at(16, 15)),
      span(at(16, 23), at(17, 8)),
    ];

    expect(usualBedtime(spans)).toBe(20.5);
  });
});

describe("usual bedtime on a night with a clock change", () => {
  const originalZone = process.env.TZ;

  afterEach(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  it.each([
    { zone: "America/New_York", y: 2026, m: 2, first: 6 }, // forward on 8 March
    { zone: "America/New_York", y: 2026, m: 9, first: 30 }, // back on 1 November
    { zone: "Australia/Sydney", y: 2026, m: 9, first: 2 }, // forward on 4 October
    { zone: "Australia/Sydney", y: 2026, m: 3, first: 3 }, // back on 5 April
  ])("reads the wall clock in $zone, month $m", ({ zone, y, m, first }) => {
    process.env.TZ = zone;
    year = y;
    month = m;
    const spans = daysWithBedtimes(first, [
      [23, 30],
      [24, 30],
      [23, 45],
      [24, 15],
    ]);

    expect(at(first - 1, 12).getTimezoneOffset()).not.toBe(
      at(first + 4, 12).getTimezoneOffset()
    );
    expect(usualBedtime(spans)).toBe(24);
  });
});

describe("a baby who goes to bed around midnight and wakes at 10:00", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sees a nap on the card and the widget, not Nighttime", () => {
    year = 2026;
    month = 9;
    const now = at(16, 12, 50);
    vi.useFakeTimers({ now });
    const bedtimes: [number, number][] = [
      [23, 30],
      [24, 30],
      [23, 45],
      [24, 15],
      [23, 30],
      [24, 30],
    ];
    const spans = [
      span(at(9, 23, 45), at(10, 10)),
      ...bedtimes.flatMap(([hour, minute], i) => [
        span(at(10 + i, 13), at(10 + i, 14)),
        span(at(10 + i, 17), at(10 + i, 18)),
        span(at(10 + i, hour, minute), at(11 + i, 10)),
      ]),
    ];
    const sleeps: StoredSleepEntry[] = spans.map((sleep, i) => ({
      id: `sleep-${i}`,
      babyId: "baby-1",
      type: i % 3 === 0 ? "night" : "nap",
      startedAt: sleep.startedAt.toISOString(),
      endedAt: sleep.endedAt.toISOString(),
      createdAt: sleep.startedAt.toISOString(),
      updatedAt: sleep.endedAt.toISOString(),
    }));
    const history = processSleepData(sleeps, 25);

    const result = deriveSleepPredictionPresentation({
      hasSelectedBaby: true,
      birthDate: "2026-02-01",
      predictionBannerDismissed: false,
      wakeWindowConfig: {
        enabled: true,
        napCount: 2,
        slots: [],
        source: "age_based",
        dayStartHour: 9,
        dayEndHour: 22,
        dayBoundariesConfigured: true,
        napContinuationMinutes: 25,
      },
      isComputingModel: false,
      activeSleepType: null,
      sleeps,
      model: computeSleepModel(history, 9, 22, 8),
      qualifyingDayCount: getQualifyingDayCount(history, 9, 22, 8),
      hasPendingMorningConfirmation: false,
      selectedNapCount: null,
      selectedNapCountLoaded: true,
      completedNapsToday: 0,
      now,
    });

    expect(result.effectiveCardState).toBe("prediction");
    expect(result.prediction?.predictedTime).toEqual(at(16, 13));
    expect(result.widgetState).toEqual({
      state: "nextNap",
      predictedAt: at(16, 13).toISOString(),
    });
  });
});
