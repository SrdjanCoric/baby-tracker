import { describe, it, expect } from "vitest";
import {
  buildDayViewData,
  buildWeekViewData,
  calculateSleepSummary,
  buildDailySleepBars,
  getHoursForAxis,
  getEvenHoursForAxis,
  getNowPosition,
  getNowFraction,
  formatWeekRange,
  formatDateLabel,
  sleepDayKey,
  classifySleepType,
  classifySleepByTimeRange,
  resolveDisplayedSleepType,
  splitSleepAtDayBoundary,
  getSleepDate,
} from "./sleep-patterns";
import type { StoredSleepEntry } from "@/services/sleep-storage";

function makeSleep(
  overrides: Partial<StoredSleepEntry> & { startedAt: string; type: "nap" | "night" }
): StoredSleepEntry {
  return {
    id: Math.random().toString(36).slice(2),
    babyId: "baby1",
    createdAt: overrides.startedAt,
    updatedAt: overrides.startedAt,
    ...overrides,
  };
}

function localISO(year: number, month: number, day: number, hour: number, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute, 0).toISOString();
}

describe("sleepDayKey", () => {
  it("returns same date when hour >= dayStartHour", () => {
    const date = new Date(2025, 2, 5, 12, 0, 0);
    expect(sleepDayKey(date, 6)).toBe("2025-03-05");
  });

  it("returns previous date when hour < dayStartHour", () => {
    const date = new Date(2025, 2, 5, 3, 0, 0);
    expect(sleepDayKey(date, 6)).toBe("2025-03-04");
  });

  it("returns same date when hour equals dayStartHour", () => {
    const date = new Date(2025, 2, 5, 7, 0, 0);
    expect(sleepDayKey(date, 7)).toBe("2025-03-05");
  });

  it("handles midnight correctly", () => {
    const date = new Date(2025, 2, 5, 0, 0, 0);
    expect(sleepDayKey(date, 6)).toBe("2025-03-04");
  });
});

describe("classifySleepType", () => {
  it("returns nap during day hours", () => {
    expect(classifySleepType(10, 6, 19)).toBe("nap");
    expect(classifySleepType(6, 6, 19)).toBe("nap");
    expect(classifySleepType(18, 6, 19)).toBe("nap");
  });

  it("returns night during night hours", () => {
    expect(classifySleepType(19, 6, 19)).toBe("night");
    expect(classifySleepType(23, 6, 19)).toBe("night");
    expect(classifySleepType(3, 6, 19)).toBe("night");
    expect(classifySleepType(5, 6, 19)).toBe("night");
  });

  it("handles boundary at dayStartHour", () => {
    expect(classifySleepType(7, 7, 19)).toBe("nap");
    expect(classifySleepType(6, 7, 19)).toBe("night");
  });

  it("handles boundary at dayEndHour", () => {
    expect(classifySleepType(19, 6, 19)).toBe("night");
    expect(classifySleepType(18, 6, 19)).toBe("nap");
  });
});

describe("splitSleepAtDayBoundary", () => {
  it("returns empty for sleep without endedAt", () => {
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 10, 0),
      type: "nap",
    });
    expect(splitSleepAtDayBoundary(sleep, 6, 19)).toHaveLength(0);
  });

  it("returns single segment for same-day sleep", () => {
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 10, 0),
      endedAt: localISO(2025, 3, 5, 11, 0),
      type: "nap",
      durationSeconds: 3600,
    });
    const segs = splitSleepAtDayBoundary(sleep, 6, 19);
    expect(segs).toHaveLength(1);
    expect(segs[0].dateKey).toBe("2025-03-05");
    expect(segs[0].seconds).toBe(3600);
    expect(segs[0].type).toBe("nap");
  });

  it("splits at dayStartHour boundary", () => {
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 4, 0),
      endedAt: localISO(2025, 3, 5, 8, 0),
      type: "night",
      durationSeconds: 4 * 3600,
    });
    const segs = splitSleepAtDayBoundary(sleep, 6, 19);
    expect(segs).toHaveLength(2);
    expect(segs[0].dateKey).toBe("2025-03-04");
    expect(segs[0].seconds).toBe(2 * 3600);
    expect(segs[0].type).toBe("night");
    expect(segs[1].dateKey).toBe("2025-03-05");
    expect(segs[1].seconds).toBe(2 * 3600);
    expect(segs[1].type).toBe("nap");
  });

  it("auto-classifies type based on segment start hour", () => {
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 20, 0),
      endedAt: localISO(2025, 3, 6, 8, 0),
      type: "night",
      durationSeconds: 12 * 3600,
    });
    const segs = splitSleepAtDayBoundary(sleep, 7, 19);
    expect(segs).toHaveLength(2);
    expect(segs[0].type).toBe("night");
    expect(segs[1].type).toBe("nap");
  });

  it("handles overnight sleep staying in one segment when not crossing dayStartHour", () => {
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 4, 23, 0),
      endedAt: localISO(2025, 3, 5, 2, 0),
      type: "night",
      durationSeconds: 3 * 3600,
    });
    const segs = splitSleepAtDayBoundary(sleep, 6, 19);
    expect(segs).toHaveLength(1);
    expect(segs[0].dateKey).toBe("2025-03-04");
    expect(segs[0].seconds).toBe(3 * 3600);
    expect(segs[0].type).toBe("night");
  });

  it("splits sleep crossing dayStartHour=7", () => {
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 6, 0),
      endedAt: localISO(2025, 3, 5, 8, 0),
      type: "night",
      durationSeconds: 2 * 3600,
    });
    const segs = splitSleepAtDayBoundary(sleep, 7, 19);
    expect(segs).toHaveLength(2);
    expect(segs[0].dateKey).toBe("2025-03-04");
    expect(segs[0].seconds).toBe(3600);
    expect(segs[0].type).toBe("night");
    expect(segs[1].dateKey).toBe("2025-03-05");
    expect(segs[1].seconds).toBe(3600);
    expect(segs[1].type).toBe("nap");
  });
});

describe("buildDayViewData", () => {
  const pxPerHour = 60;

  it("positions a mid-day nap correctly", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 12, 0),
      endedAt: localISO(2025, 3, 5, 13, 0),
      type: "nap",
      durationSeconds: 3600,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);

    expect(result.blocks).toHaveLength(1);
    const block = result.blocks[0];
    expect(block.type).toBe("nap");
    expect(block.durationSeconds).toBe(3600);
    expect(block.heightPx).toBeCloseTo(60, 0);
    expect(block.topPx).toBeCloseTo(6 * 60, 0);
  });

  it("clips sleep that starts before 6AM window", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 4, 0),
      endedAt: localISO(2025, 3, 5, 8, 0),
      type: "night",
      durationSeconds: 4 * 3600,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);
    expect(result.blocks).toHaveLength(1);
    const block = result.blocks[0];
    expect(block.topPx).toBe(0);
    expect(block.heightPx).toBeCloseTo(2 * 60, 0);
  });

  it("handles in-progress sleep (no endedAt)", () => {
    const date = new Date(2025, 2, 5);
    const now = new Date(2025, 2, 5, 14, 0, 0);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 13, 0),
      type: "nap",
    });

    const result = buildDayViewData([sleep], date, pxPerHour, now);
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0].heightPx).toBeCloseTo(60, 0);
  });

  it("excludes sleeps outside the day window", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 4, 10, 0),
      endedAt: localISO(2025, 3, 4, 11, 0),
      type: "nap",
      durationSeconds: 3600,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);
    expect(result.blocks).toHaveLength(0);
  });

  it("returns formatted date label for today's date", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const result = buildDayViewData([], new Date(2025, 2, 5), pxPerHour, now, 6, "en");
    expect(result.dateLabel).toContain("Mar");
    expect(result.dateLabel).toContain("5");
  });

  it("returns formatted date label for yesterday's date", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const result = buildDayViewData([], new Date(2025, 2, 4), pxPerHour, now, 6, "en");
    expect(result.dateLabel).toContain("Mar");
    expect(result.dateLabel).toContain("4");
  });

  it("enforces minimum block height", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 12, 0),
      endedAt: localISO(2025, 3, 5, 12, 0),
      type: "nap",
      durationSeconds: 30,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);
    expect(result.blocks[0].heightPx).toBeGreaterThanOrEqual(4);
  });

  it("returns empty blocks for empty sleeps array", () => {
    const result = buildDayViewData([], new Date(2025, 2, 5), pxPerHour);
    expect(result.blocks).toHaveLength(0);
  });

  it("positions a sleep at top when dayStartHour matches sleep start", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 7, 0),
      endedAt: localISO(2025, 3, 5, 8, 0),
      type: "nap",
      durationSeconds: 3600,
    });

    const result = buildDayViewData([sleep], date, pxPerHour, new Date(2025, 2, 5, 18, 0, 0), 7);

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0].topPx).toBeCloseTo(0, 0);
    expect(result.blocks[0].heightPx).toBeCloseTo(60, 0);
  });

  it("uses clamped duration for blocks that extend beyond the day window", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 4, 0),
      endedAt: localISO(2025, 3, 5, 8, 0),
      type: "night",
      durationSeconds: 4 * 3600,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0].durationSeconds).toBe(2 * 3600);
  });

  it("attributes overnight sleep before dayStartHour to previous sleep day", () => {
    const today = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 4, 23, 33),
      endedAt: localISO(2025, 3, 5, 1, 33),
      type: "night",
      durationSeconds: 2 * 3600,
    });

    const result = buildDayViewData([sleep], today, pxPerHour);
    expect(result.blocks).toHaveLength(0);
    expect(result.totalSleepSeconds).toBe(0);
  });

  it("includes overnight sleep crossing dayStartHour in totalSleepSeconds", () => {
    const today = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 4, 23, 0),
      endedAt: localISO(2025, 3, 5, 8, 0),
      type: "night",
      durationSeconds: 9 * 3600,
    });

    const result = buildDayViewData([sleep], today, pxPerHour);
    expect(result.totalSleepSeconds).toBe(2 * 3600);
  });

  it("totalSleepSeconds matches block sum for same-day sleep", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 12, 0),
      endedAt: localISO(2025, 3, 5, 13, 0),
      type: "nap",
      durationSeconds: 3600,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);
    expect(result.totalSleepSeconds).toBe(3600);
  });

  it("counts partially overlapping sleeps once", () => {
    const date = new Date(2025, 2, 5);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 12, 0),
        endedAt: localISO(2025, 3, 5, 13, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 12, 30),
        endedAt: localISO(2025, 3, 5, 13, 30),
        type: "nap",
        durationSeconds: 3600,
      }),
    ];

    const result = buildDayViewData(sleeps, date, pxPerHour);

    expect(result.totalSleepSeconds).toBe(90 * 60);
  });

  it("excludes sleep before custom dayStartHour window", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 6, 0),
      endedAt: localISO(2025, 3, 5, 6, 30),
      type: "nap",
      durationSeconds: 1800,
    });

    const result = buildDayViewData([sleep], date, pxPerHour, new Date(2025, 2, 5, 18, 0, 0), 7);

    expect(result.blocks).toHaveLength(0);
  });

  it("classifies a block by the clock when the sleep has no saved type", () => {
    const date = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 20, 0),
      endedAt: localISO(2025, 3, 5, 21, 0),
      type: undefined as unknown as "night",
      durationSeconds: 3600,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);
    expect(result.blocks[0].type).toBe("night");
  });
});

describe("chart sleep type and joined naps", () => {
  const pxPerHour = 60;
  const date = new Date(2027, 2, 5);

  it("shows a morning sleep saved as night sleep as night in the day chart", () => {
    const sleep = makeSleep({
      startedAt: localISO(2027, 3, 5, 8, 0),
      endedAt: localISO(2027, 3, 5, 10, 32),
      type: "night",
      durationSeconds: 152 * 60,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);

    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0].type).toBe("night");
  });

  it("shows an evening sleep saved as a nap as a nap in the day chart", () => {
    const sleep = makeSleep({
      startedAt: localISO(2027, 3, 5, 20, 0),
      endedAt: localISO(2027, 3, 5, 20, 40),
      type: "nap",
      durationSeconds: 40 * 60,
    });

    const result = buildDayViewData([sleep], date, pxPerHour);

    expect(result.blocks[0].type).toBe("nap");
  });

  it("draws naps within the continuation time as one block of time asleep", () => {
    const sleeps = [
      makeSleep({
        id: "a",
        startedAt: localISO(2027, 3, 5, 13, 0),
        endedAt: localISO(2027, 3, 5, 13, 40),
        type: "nap",
        durationSeconds: 40 * 60,
      }),
      makeSleep({
        id: "b",
        startedAt: localISO(2027, 3, 5, 13, 45),
        endedAt: localISO(2027, 3, 5, 14, 30),
        type: "nap",
        durationSeconds: 45 * 60,
      }),
    ];

    const result = buildDayViewData(sleeps, date, pxPerHour, new Date(2027, 2, 5, 18), 6, "en", 19, 20);

    expect(result.blocks).toHaveLength(1);
    // 13:00 to 14:30 is 90 px at 60 px per hour.
    expect(result.blocks[0].heightPx).toBeCloseTo(90);
    // 40 min + 45 min asleep; the 5 awake minutes are not counted.
    expect(result.blocks[0].durationSeconds).toBe(85 * 60);
    expect(result.totalSleepSeconds).toBe(85 * 60);
  });

  it("keeps naps apart when the awake gap is longer than the continuation time", () => {
    const sleeps = [
      makeSleep({
        id: "a",
        startedAt: localISO(2027, 3, 5, 13, 0),
        endedAt: localISO(2027, 3, 5, 13, 40),
        type: "nap",
        durationSeconds: 40 * 60,
      }),
      makeSleep({
        id: "b",
        startedAt: localISO(2027, 3, 5, 14, 5),
        endedAt: localISO(2027, 3, 5, 14, 30),
        type: "nap",
        durationSeconds: 25 * 60,
      }),
    ];

    const result = buildDayViewData(sleeps, date, pxPerHour, new Date(2027, 2, 5, 18), 6, "en", 19, 20);

    expect(result.blocks).toHaveLength(2);
  });

  it("never joins a nap to a night sleep", () => {
    const sleeps = [
      makeSleep({
        id: "a",
        startedAt: localISO(2027, 3, 5, 6, 30),
        endedAt: localISO(2027, 3, 5, 7, 30),
        type: "night",
        durationSeconds: 3600,
      }),
      makeSleep({
        id: "b",
        startedAt: localISO(2027, 3, 5, 7, 35),
        endedAt: localISO(2027, 3, 5, 8, 30),
        type: "nap",
        durationSeconds: 55 * 60,
      }),
    ];

    const result = buildDayViewData(sleeps, date, pxPerHour, new Date(2027, 2, 5, 18), 6, "en", 19, 20);

    expect(result.blocks.map((block) => block.type)).toEqual(["night", "nap"]);
  });

  it("uses the saved type and joined naps in the week chart", () => {
    const sleeps = [
      makeSleep({
        id: "n",
        startedAt: localISO(2027, 3, 5, 8, 0),
        endedAt: localISO(2027, 3, 5, 9, 0),
        type: "night",
        durationSeconds: 3600,
      }),
      makeSleep({
        id: "a",
        startedAt: localISO(2027, 3, 5, 13, 0),
        endedAt: localISO(2027, 3, 5, 13, 40),
        type: "nap",
        durationSeconds: 40 * 60,
      }),
      makeSleep({
        id: "b",
        startedAt: localISO(2027, 3, 5, 13, 45),
        endedAt: localISO(2027, 3, 5, 14, 30),
        type: "nap",
        durationSeconds: 45 * 60,
      }),
    ];

    const columns = buildWeekViewData(sleeps, date, new Date(2027, 2, 5, 18), 6, "en", 19, 20);
    const today = columns[columns.length - 1];

    expect(today.blocks.map((block) => block.type)).toEqual(["night", "nap"]);
  });
});

describe("resolveDisplayedSleepType", () => {
  const resolve = (
    sleep: { type: "nap" | "night"; morningClassification?: StoredSleepEntry["morningClassification"] },
    start: Date,
    end: Date
  ) => resolveDisplayedSleepType(sleep, start, end, 7, 20);

  it("shows the saved type for a sleep that starts on 26 November 2026 or later", () => {
    expect(
      resolve({ type: "night" }, new Date(2026, 10, 26, 8, 0), new Date(2026, 10, 26, 10, 30))
    ).toBe("night");
    expect(
      resolve({ type: "nap" }, new Date(2026, 10, 26, 21, 0), new Date(2026, 10, 26, 21, 40))
    ).toBe("nap");
  });

  it("classifies a sleep that starts before 26 November 2026 by the clock", () => {
    // A long night saved as a nap by an old app version still shows as night.
    expect(
      resolve({ type: "nap" }, new Date(2026, 10, 25, 19, 14), new Date(2026, 10, 26, 6, 53))
    ).toBe("night");
    expect(
      resolve({ type: "night" }, new Date(2026, 10, 25, 13, 0), new Date(2026, 10, 25, 14, 0))
    ).toBe("nap");
  });

  it("lets a morning answer decide at any age", () => {
    expect(
      resolve(
        { type: "nap", morningClassification: "confirmed_night_continuation" },
        new Date(2026, 7, 3, 8, 0),
        new Date(2026, 7, 3, 10, 30)
      )
    ).toBe("night");
    expect(
      resolve(
        { type: "night", morningClassification: "confirmed_first_nap" },
        new Date(2026, 7, 3, 5, 30),
        new Date(2026, 7, 3, 6, 15)
      )
    ).toBe("nap");
  });
});

describe("buildWeekViewData", () => {
  it("returns 7 columns", () => {
    const result = buildWeekViewData([], new Date(2025, 2, 5));
    expect(result).toHaveLength(7);
  });

  it("marks today correctly", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const result = buildWeekViewData([], new Date(2025, 2, 5), now);
    const todayCol = result.find((c) => c.isToday);
    expect(todayCol).toBeDefined();
    expect(todayCol!.dateNum).toBe("5");
  });

  it("has correct day labels for last column", () => {
    const weekEnd = new Date(2025, 2, 5);
    const result = buildWeekViewData([], weekEnd, new Date(), 6, "en");
    const expectedDay = weekEnd.toLocaleDateString("en", { weekday: "short" });
    expect(result[6].dayLabel).toBe(expectedDay);
  });

  it("places sleep blocks with correct fractions", () => {
    const weekEnd = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 12, 0),
      endedAt: localISO(2025, 3, 5, 14, 0),
      type: "nap",
      durationSeconds: 7200,
    });

    const now = new Date(2025, 2, 5, 18, 0, 0);
    const result = buildWeekViewData([sleep], weekEnd, now);

    const todayCol = result[6];
    expect(todayCol.blocks).toHaveLength(1);
    expect(todayCol.blocks[0].topFraction).toBeCloseTo(6 / 24, 2);
    expect(todayCol.blocks[0].heightFraction).toBeCloseTo(2 / 24, 2);
  });

  it("uses locale for day labels", () => {
    const weekEnd = new Date(2025, 2, 5);
    const result = buildWeekViewData([], weekEnd, new Date(), 6, "es");
    expect(result[6].dayLabel).toBe(
      weekEnd.toLocaleDateString("es", { weekday: "short" })
    );
  });

  it("classifies a block by the clock when the sleep has no saved type", () => {
    const weekEnd = new Date(2025, 2, 5);
    const sleep = makeSleep({
      startedAt: localISO(2025, 3, 5, 21, 0),
      endedAt: localISO(2025, 3, 5, 22, 0),
      type: undefined as unknown as "night",
      durationSeconds: 3600,
    });

    const now = new Date(2025, 2, 5, 23, 0, 0);
    const result = buildWeekViewData([sleep], weekEnd, now);
    const todayCol = result[6];
    expect(todayCol.blocks[0].type).toBe("night");
  });
});

describe("calculateSleepSummary", () => {
  it("returns empty summary for no sleeps", () => {
    const result = calculateSleepSummary([]);
    expect(result.avgBedtime).toBeNull();
    expect(result.avgWakeTime).toBeNull();
    expect(result.avgTotalSleepSeconds).toBe(0);
    expect(result.longestStretchSeconds).toBe(0);
    expect(result.bedtimeTrend).toHaveLength(0);
  });

  it("calculates avg bedtime and wake time", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 4, 21, 0),
        endedAt: localISO(2025, 3, 5, 7, 0),
        type: "night",
        durationSeconds: 10 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 3, 22, 0),
        endedAt: localISO(2025, 3, 4, 6, 0),
        type: "night",
        durationSeconds: 8 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.avgBedtime).not.toBeNull();
    expect(result.avgWakeTime).not.toBeNull();
    expect(result.longestStretchSeconds).toBe(10 * 3600);
  });

  it("calculates nap averages", () => {
    const now = new Date(2025, 2, 6, 18, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 0),
        endedAt: localISO(2025, 3, 5, 11, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 14, 0),
        endedAt: localISO(2025, 3, 5, 15, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.avgNapDurationSeconds).toBe(3600);
  });

  it("computes each nap slot over the days when that slot occurred", () => {
    const now = new Date(2025, 2, 9, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 0),
        endedAt: localISO(2025, 3, 5, 10, 30),
        type: "nap",
        durationSeconds: 30 * 60,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 14, 0),
        endedAt: localISO(2025, 3, 5, 14, 45),
        type: "nap",
        durationSeconds: 45 * 60,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 6, 10, 30),
        endedAt: localISO(2025, 3, 6, 11, 30),
        type: "nap",
        durationSeconds: 60 * 60,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 6, 14, 30),
        endedAt: localISO(2025, 3, 6, 15, 30),
        type: "nap",
        durationSeconds: 60 * 60,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 7, 11, 0),
        endedAt: localISO(2025, 3, 7, 12, 30),
        type: "nap",
        durationSeconds: 90 * 60,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 7, 15, 0),
        endedAt: localISO(2025, 3, 7, 16, 15),
        type: "nap",
        durationSeconds: 75 * 60,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);

    expect(result.napSchedule).toHaveLength(2);
    expect(result.napSchedule[0]).toMatchObject({
      ordinal: 1,
      avgDurationSeconds: 60 * 60,
      occurrenceCount: 3,
    });
    expect(result.napSchedule[0].avgStartTime.getHours()).toBe(10);
    expect(result.napSchedule[0].avgStartTime.getMinutes()).toBe(30);
    expect(result.napSchedule[1]).toMatchObject({
      ordinal: 2,
      avgDurationSeconds: 60 * 60,
      occurrenceCount: 3,
    });
    expect(result.napSchedule[1].avgStartTime.getHours()).toBe(14);
    expect(result.napSchedule[1].avgStartTime.getMinutes()).toBe(30);
  });

  it("numbers a nap before day start as the first nap of its calendar date", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [3, 4, 5].flatMap((day) => [
      makeSleep({
        startedAt: localISO(2025, 3, day, 10, 0),
        endedAt: localISO(2025, 3, day, 10, 30),
        type: "nap",
        durationSeconds: 30 * 60,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, day + 1, 5, 30),
        endedAt: localISO(2025, 3, day + 1, 7, 0),
        type: "nap",
        durationSeconds: 90 * 60,
      }),
    ]);

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);

    expect(result.nappingDays).toBe(4);
    expect(result.napScheduleNappingDays).toBe(4);
    expect(result.napSchedule).toMatchObject([
      { ordinal: 1, avgDurationSeconds: 75 * 60, occurrenceCount: 4 },
    ]);
    expect(result.napSchedule[0].avgStartTime.getHours()).toBeLessThan(10);
  });

  it("uses a nap's full duration when its calendar date is inside the range", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [5, 6, 7].map((day) =>
      makeSleep({
        startedAt: localISO(2025, 3, day, 5, 30),
        endedAt: localISO(2025, 3, day, 7, 0),
        type: "nap",
        durationSeconds: 90 * 60,
      })
    );

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);

    expect(result.napSchedule).toMatchObject([
      { ordinal: 1, avgDurationSeconds: 90 * 60, occurrenceCount: 3 },
    ]);
  });

  it("shifts later naps up when a sleep-day skips its first usual nap", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      ...[3, 4].flatMap((day) => [
        makeSleep({
          startedAt: localISO(2025, 3, day, 9, 0),
          endedAt: localISO(2025, 3, day, 9, 30),
          type: "nap",
          durationSeconds: 30 * 60,
        }),
        makeSleep({
          startedAt: localISO(2025, 3, day, 13, 0),
          endedAt: localISO(2025, 3, day, 14, 0),
          type: "nap",
          durationSeconds: 60 * 60,
        }),
      ]),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 13, 0),
        endedAt: localISO(2025, 3, 5, 15, 0),
        type: "nap",
        durationSeconds: 2 * 60 * 60,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);

    expect(result.napSchedule).toMatchObject([
      { ordinal: 1, avgDurationSeconds: 60 * 60, occurrenceCount: 3 },
    ]);
  });

  it("includes a slot at exactly three occurrences and thirty percent", () => {
    const now = new Date(2025, 2, 15, 12, 0, 0);
    const sleeps = Array.from({ length: 10 }, (_, index) => index + 1).flatMap(
      (day) => {
        const naps = [
          makeSleep({
            startedAt: localISO(2025, 3, day, 9, 0),
            endedAt: localISO(2025, 3, day, 9, 30),
            type: "nap",
            durationSeconds: 30 * 60,
          }),
        ];
        if (day <= 3) {
          naps.push(
            makeSleep({
              startedAt: localISO(2025, 3, day, 13, 0),
              endedAt: localISO(2025, 3, day, 14, 0),
              type: "nap",
              durationSeconds: 60 * 60,
            })
          );
        }
        return naps;
      }
    );

    const result = calculateSleepSummary(sleeps, 30, now);

    expect(result.napScheduleNappingDays).toBe(10);
    expect(result.napSchedule.map(({ ordinal, occurrenceCount }) => ({
      ordinal,
      occurrenceCount,
    }))).toEqual([
      { ordinal: 1, occurrenceCount: 10 },
      { ordinal: 2, occurrenceCount: 3 },
    ]);
  });

  it("filters slots that fail either the count floor or the napping-day share", () => {
    const now = new Date(2025, 2, 15, 12, 0, 0);
    const buildRange = (nappingDays: number, secondNapDays: number) =>
      Array.from({ length: nappingDays }, (_, index) => index + 1).flatMap(
        (day) => {
          const naps = [
            makeSleep({
              startedAt: localISO(2025, 3, day, 9, 0),
              endedAt: localISO(2025, 3, day, 9, 30),
              type: "nap",
              durationSeconds: 30 * 60,
            }),
          ];
          if (day <= secondNapDays) {
            naps.push(
              makeSleep({
                startedAt: localISO(2025, 3, day, 13, 0),
                endedAt: localISO(2025, 3, day, 14, 0),
                type: "nap",
                durationSeconds: 60 * 60,
              })
            );
          }
          return naps;
        }
      );

    const belowCount = calculateSleepSummary(buildRange(3, 2), 30, now);
    const belowShare = calculateSleepSummary(buildRange(11, 3), 30, now);

    expect(belowCount.napSchedule.map((slot) => slot.ordinal)).toEqual([1]);
    expect(belowShare.napSchedule.map((slot) => slot.ordinal)).toEqual([1]);
  });

  it("uses the circular time mean for nap starts around midnight", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      [3, 23, 50],
      [5, 0, 10],
      [6, 0, 0],
    ].map(([day, hour, minute]) => {
      const startedAt = new Date(2025, 2, day, hour, minute, 0);
      const endedAt = new Date(startedAt.getTime() + 30 * 60 * 1000);
      return makeSleep({
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        type: "nap",
        durationSeconds: 30 * 60,
      });
    });

    const result = calculateSleepSummary(sleeps, 7, now, 22, 2);

    expect(result.napSchedule).toHaveLength(1);
    expect(result.napSchedule[0].avgStartTime.getHours()).toBe(0);
    expect(result.napSchedule[0].avgStartTime.getMinutes()).toBe(0);
  });

  it("averages nap time over napping days instead of all days with sleep", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 4, 20, 0),
        endedAt: localISO(2025, 3, 4, 23, 0),
        type: "night",
        durationSeconds: 3 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 0),
        endedAt: localISO(2025, 3, 5, 11, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 6, 10, 0),
        endedAt: localISO(2025, 3, 6, 12, 0),
        type: "nap",
        durationSeconds: 2 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);

    expect(result.avgNapTimeSeconds).toBe(90 * 60);
    expect(result.nappingDays).toBe(2);
    expect(result.avgTotalSleepSeconds).toBe(2 * 3600);
  });

  it("returns zero nap time and napping days when the range has only night sleep", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 6, 20, 0),
        endedAt: localISO(2025, 3, 7, 7, 0),
        type: "night",
        durationSeconds: 11 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);

    expect(result.avgNapTimeSeconds).toBe(0);
    expect(result.nappingDays).toBe(0);
  });

  it("attributes an after-midnight nap to its calendar day", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 6, 10, 0),
        endedAt: localISO(2025, 3, 6, 11, 0),
        type: "nap",
        durationSeconds: 60 * 60,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 7, 5, 30),
        endedAt: localISO(2025, 3, 7, 7, 0),
        type: "nap",
        durationSeconds: 90 * 60,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);

    expect(result.avgNapTimeSeconds).toBe(75 * 60);
    expect(result.nappingDays).toBe(2);
  });

  it("handles days with no sleep data", () => {
    const now = new Date(2025, 2, 6, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 0),
        endedAt: localISO(2025, 3, 5, 11, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.avgTotalSleepSeconds).toBe(3600);
  });

  it.each([7, 14, 30])(
    "uses the %i most recent completed sleep days for every average and bar",
    (days) => {
      const now = new Date(2026, 7, 1, 18, 0, 0);
      const completedSleeps = Array.from({ length: days }, (_, index) => {
        const date = new Date(2026, 6, 31 - index, 21, 0, 0);
        const end = new Date(date);
        end.setDate(end.getDate() + 1);
        end.setHours(7, 0, 0, 0);
        return makeSleep({
          startedAt: date.toISOString(),
          endedAt: end.toISOString(),
          type: "night",
          durationSeconds: 10 * 3600,
        });
      });
      const partialCurrentDay = makeSleep({
        startedAt: localISO(2026, 8, 1, 12, 0),
        endedAt: localISO(2026, 8, 1, 13, 0),
        type: "nap",
        durationSeconds: 3600,
      });

      const summary = calculateSleepSummary(
        [...completedSleeps, partialCurrentDay],
        days,
        now,
        9,
        21
      );
      const bars = buildDailySleepBars(
        [...completedSleeps, partialCurrentDay],
        days,
        now,
        9,
        21
      );

      expect(summary.avgTotalSleepSeconds).toBe(10 * 3600);
      expect(summary.avgNapsPerDay).toBe(0);
      expect(summary.avgNapDurationSeconds).toBe(0);
      expect(bars).toHaveLength(days);
      expect(bars[0].dateKey).toBe(
        days === 7 ? "2026-07-25" : days === 14 ? "2026-07-18" : "2026-07-02"
      );
      expect(bars.at(-1)?.dateKey).toBe("2026-07-31");
      expect(bars.some((bar) => bar.dateKey === "2026-08-01")).toBe(false);
    }
  );

  it("uses interval union for overlapping sleep averages", () => {
    const now = new Date(2025, 2, 6, 18, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 0),
        endedAt: localISO(2025, 3, 5, 12, 0),
        type: "nap",
        durationSeconds: 2 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 30),
        endedAt: localISO(2025, 3, 5, 11, 0),
        type: "nap",
        durationSeconds: 30 * 60,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);

    expect(result.avgTotalSleepSeconds).toBe(2 * 3600);
    expect(result.longestStretchSeconds).toBe(2 * 3600);
  });

  it("excludes in-progress sleeps without endedAt", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 0),
        type: "nap",
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.avgTotalSleepSeconds).toBe(0);
  });

  it("calculates night wakings when multiple night sessions on same day", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 4, 21, 0),
        endedAt: localISO(2025, 3, 4, 23, 30),
        type: "night",
        durationSeconds: 2.5 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 4, 23, 45),
        endedAt: localISO(2025, 3, 5, 3, 0),
        type: "night",
        durationSeconds: 3.25 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.nightWakingsPerNight).toBeGreaterThan(0);
  });

  it("groups night entries spanning midnight into the same sleep night", () => {
    const now = new Date(2025, 2, 6, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 20, 0),
        endedAt: localISO(2025, 3, 5, 23, 30),
        type: "night",
        durationSeconds: 3.5 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 6, 1, 0),
        endedAt: localISO(2025, 3, 6, 5, 30),
        type: "night",
        durationSeconds: 4.5 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);
    expect(result.avgBedtime).not.toBeNull();
    expect(result.avgBedtime!.getHours()).toBe(20);
    expect(result.avgBedtime!.getMinutes()).toBe(0);
    expect(result.avgWakeTime).not.toBeNull();
    expect(result.avgWakeTime!.getHours()).toBe(5);
    expect(result.avgWakeTime!.getMinutes()).toBe(30);
    expect(result.nightWakingsPerNight).toBe(1);
  });

  it("groups every fragment by its selected sleep-day key", () => {
    const now = new Date(2026, 7, 1, 18, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2026, 7, 31, 20, 35),
        endedAt: localISO(2026, 8, 1, 0, 20),
        type: "night",
        durationSeconds: 3 * 3600 + 45 * 60,
      }),
      makeSleep({
        startedAt: localISO(2026, 8, 1, 2, 15),
        endedAt: localISO(2026, 8, 1, 6, 55),
        type: "night",
        durationSeconds: 4 * 3600 + 40 * 60,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 9, 21);

    expect(result.bedtimeTrend).toHaveLength(1);
    expect(result.wakeTimeTrend).toHaveLength(1);
    expect(result.avgBedtime?.getHours()).toBe(20);
    expect(result.avgBedtime?.getMinutes()).toBe(35);
    expect(result.avgWakeTime?.getHours()).toBe(6);
    expect(result.avgWakeTime?.getMinutes()).toBe(55);
    expect(result.nightWakingsPerNight).toBe(1);
  });

  it("excludes the incomplete current night before day-start", () => {
    const now = new Date(2026, 7, 1, 8, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2026, 7, 30, 21, 0),
        endedAt: localISO(2026, 7, 31, 7, 0),
        type: "night",
        durationSeconds: 10 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2026, 7, 31, 20, 35),
        endedAt: localISO(2026, 8, 1, 0, 20),
        type: "night",
        durationSeconds: 3 * 3600 + 45 * 60,
      }),
      makeSleep({
        startedAt: localISO(2026, 8, 1, 2, 15),
        endedAt: localISO(2026, 8, 1, 6, 55),
        type: "night",
        durationSeconds: 4 * 3600 + 40 * 60,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 9, 21);

    expect(result.bedtimeTrend).toHaveLength(1);
    expect(result.wakeTimeTrend).toHaveLength(1);
    expect(result.avgBedtime?.getHours()).toBe(21);
    expect(result.avgWakeTime?.getHours()).toBe(7);
  });

  it("leaves a night sleep that started before the range out of the bedtime trend", () => {
    const now = new Date(2026, 7, 1, 18, 0, 0);
    const sleeps = Array.from({ length: 6 }, (_, index) => {
      const start = new Date(2026, 6, 26 + index, 21, 0, 0);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      end.setHours(7, 0, 0, 0);
      return makeSleep({
        startedAt: start.toISOString(),
        endedAt: end.toISOString(),
        type: "night",
        durationSeconds: 10 * 3600,
      });
    });
    sleeps.unshift(
      makeSleep({
        startedAt: localISO(2026, 7, 25, 7, 30),
        endedAt: localISO(2026, 7, 25, 9, 30),
        type: "night",
        durationSeconds: 2 * 3600,
      })
    );

    const result = calculateSleepSummary(sleeps, 7, now, 9, 21);

    expect(result.bedtimeTrend).toHaveLength(6);
    expect(result.bedtimeTrend[0].date).toEqual(
      new Date(2026, 6, 26, 12, 0, 0)
    );
  });

  it("counts the selected portion of a nap overlapping the oldest boundary", () => {
    const now = new Date(2026, 7, 1, 18, 0, 0);
    const sleep = makeSleep({
      startedAt: localISO(2026, 7, 25, 8, 30),
      endedAt: localISO(2026, 7, 25, 10, 0),
      type: "nap",
      durationSeconds: 90 * 60,
    });

    const result = calculateSleepSummary([sleep], 7, now, 9, 21);

    expect(result.avgTotalSleepSeconds).toBe(60 * 60);
    expect(result.avgNapsPerDay).toBe(1);
    expect(result.avgNapDurationSeconds).toBe(60 * 60);
  });

  it("averages 21:00, 23:00, and 01:00 circularly to 23:00", () => {
    const now = new Date(2026, 7, 1, 18, 0, 0);
    const sleeps = [
      [28, 21],
      [29, 23],
      [31, 1],
    ].map(([day, hour]) => {
      const start = new Date(2026, 6, day, hour, 0, 0);
      const end = new Date(start);
      end.setHours(end.getHours() + 4);
      return makeSleep({
        startedAt: start.toISOString(),
        endedAt: end.toISOString(),
        type: "night",
        durationSeconds: 4 * 3600,
      });
    });

    const result = calculateSleepSummary(sleeps, 7, now, 9, 21);

    expect(result.avgBedtime?.getHours()).toBe(23);
    expect(result.avgBedtime?.getMinutes()).toBe(0);
  });

  it("averages bedtimes across multiple nights correctly", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 19, 30),
        endedAt: localISO(2025, 3, 6, 6, 0),
        type: "night",
        durationSeconds: 10.5 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 6, 20, 30),
        endedAt: localISO(2025, 3, 7, 7, 0),
        type: "night",
        durationSeconds: 10.5 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);
    expect(result.avgBedtime!.getHours()).toBe(20);
    expect(result.avgBedtime!.getMinutes()).toBe(0);
    expect(result.avgWakeTime!.getHours()).toBe(6);
    expect(result.avgWakeTime!.getMinutes()).toBe(30);
  });

  it("averages bedtimes across midnight correctly", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 6, 23, 0),
        endedAt: localISO(2025, 3, 7, 7, 0),
        type: "night",
        durationSeconds: 8 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 8, 1, 0),
        endedAt: localISO(2025, 3, 8, 6, 0),
        type: "night",
        durationSeconds: 5 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);
    expect(result.avgBedtime!.getHours()).toBe(0);
    expect(result.avgBedtime!.getMinutes()).toBe(0);
    expect(result.avgWakeTime!.getHours()).toBe(6);
    expect(result.avgWakeTime!.getMinutes()).toBe(30);
  });

  it("groups entries only after midnight using dayEndHour boundary", () => {
    const now = new Date(2025, 2, 6, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 6, 2, 0),
        endedAt: localISO(2025, 3, 6, 5, 0),
        type: "night",
        durationSeconds: 3 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);
    expect(result.avgBedtime!.getHours()).toBe(2);
    expect(result.avgWakeTime!.getHours()).toBe(5);
  });

  it("averages correctly when all sleeps fall on the same day", () => {
    const now = new Date(2025, 2, 6, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 10, 0),
        endedAt: localISO(2025, 3, 5, 11, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 14, 0),
        endedAt: localISO(2025, 3, 5, 15, 30),
        type: "nap",
        durationSeconds: 5400,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 5, 20, 0),
        endedAt: localISO(2025, 3, 5, 21, 0),
        type: "night",
        durationSeconds: 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.avgTotalSleepSeconds).toBe(3600 + 5400 + 3600);
    expect(result.avgNapsPerDay).toBe(2);
    expect(result.avgNapDurationSeconds).toBe(4500);
  });

  it("handles very long sleep sessions (24+ hours) split across days", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 20, 0),
        endedAt: localISO(2025, 3, 7, 6, 0),
        type: "night",
        durationSeconds: 34 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.longestStretchSeconds).toBe(34 * 3600);
    const day5Seconds = 10 * 3600;
    const day6Seconds = 24 * 3600;
    expect(result.avgTotalSleepSeconds).toBe(
      Math.round((day5Seconds + day6Seconds) / 2)
    );
  });

  it("splits overnight sleep at dayStartHour between two sleep days", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 5, 23, 50),
        endedAt: localISO(2025, 3, 6, 8, 0),
        type: "night",
        durationSeconds: 8 * 3600 + 10 * 60,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    const day5Seconds = 6 * 3600 + 10 * 60;
    const day6Seconds = 2 * 3600;
    const totalExpected = day5Seconds + day6Seconds;
    expect(result.avgTotalSleepSeconds).toBe(Math.round(totalExpected / 2));
  });
});

describe("getHoursForAxis", () => {
  it("returns 24 hours starting from 6", () => {
    const hours = getHoursForAxis();
    expect(hours).toHaveLength(24);
    expect(hours[0]).toBe(6);
    expect(hours[hours.length - 1]).toBe(5);
  });

  it("returns 24 hours starting from custom dayStartHour", () => {
    const hours = getHoursForAxis(7);
    expect(hours).toHaveLength(24);
    expect(hours[0]).toBe(7);
    expect(hours[hours.length - 1]).toBe(6);
  });
});

describe("getEvenHoursForAxis", () => {
  it("returns 12 hours at 2-hour intervals", () => {
    const hours = getEvenHoursForAxis();
    expect(hours).toHaveLength(12);
    expect(hours[0]).toBe(6);
    expect(hours[1]).toBe(8);
  });

  it("returns 12 hours starting from custom dayStartHour", () => {
    const hours = getEvenHoursForAxis(7);
    expect(hours).toHaveLength(12);
    expect(hours[0]).toBe(7);
    expect(hours[1]).toBe(9);
  });
});

describe("getNowPosition", () => {
  it("returns position for current time within window", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const pos = getNowPosition(60, now);
    expect(pos).not.toBeNull();
    expect(pos!).toBeCloseTo(6 * 60, 0);
  });

  it("returns null for time before window start", () => {
    const now = new Date(2025, 2, 5, 4, 0, 0);
    const pos = getNowPosition(60, now);
    expect(pos).toBeNull();
  });

  it("shifts position with custom dayStartHour", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const pos = getNowPosition(60, now, 7);
    expect(pos).not.toBeNull();
    expect(pos!).toBeCloseTo(5 * 60, 0);
  });
});

describe("getNowFraction", () => {
  it("returns fraction for current time within window", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const frac = getNowFraction(now);
    expect(frac).not.toBeNull();
    expect(frac!).toBeCloseTo(0.25, 2);
  });
});

describe("formatDateLabel", () => {
  it("returns formatted date for today's date", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const label = formatDateLabel(new Date(2025, 2, 5), now, "en");
    expect(label).toContain("Mar");
    expect(label).toContain("5");
  });

  it("returns formatted date for yesterday's date", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const label = formatDateLabel(new Date(2025, 2, 4), now, "en");
    expect(label).toContain("Mar");
    expect(label).toContain("4");
  });

  it("returns formatted date for older dates", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const label = formatDateLabel(new Date(2025, 2, 1), now, "en");
    expect(label).toContain("Mar");
    expect(label).toContain("1");
  });

  it("uses provided locale for formatting", () => {
    const now = new Date(2025, 2, 5, 12, 0, 0);
    const labelEn = formatDateLabel(new Date(2025, 2, 1), now, "en");
    const labelEs = formatDateLabel(new Date(2025, 2, 1), now, "es");
    expect(labelEn).not.toBe(labelEs);
  });
});

describe("formatWeekRange", () => {
  it("formats week range with start and end dates", () => {
    const result = formatWeekRange(new Date(2025, 2, 5));
    expect(result).toContain("–");
  });

  it("includes month and day for both start and end", () => {
    const result = formatWeekRange(new Date(2025, 2, 12), "en");
    expect(result).toMatch(/\w+ \d+/);
    expect(result).toContain("–");
  });

  it("uses provided locale for date formatting", () => {
    const resultEn = formatWeekRange(new Date(2025, 2, 12), "en");
    const resultEs = formatWeekRange(new Date(2025, 2, 12), "es");
    expect(resultEn).not.toBe(resultEs);
  });
});

describe("buildDailySleepBars", () => {
  it("returns correct number of bars for 7 days", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const bars = buildDailySleepBars([], 7, now);
    expect(bars).toHaveLength(7);
  });

  it("returns correct number of bars for 14 days", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const bars = buildDailySleepBars([], 14, now);
    expect(bars).toHaveLength(14);
  });

  it("aggregates night and nap hours per day", () => {
    const now = new Date(2025, 2, 8, 18, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 7, 10, 0),
        endedAt: localISO(2025, 3, 7, 11, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 7, 14, 0),
        endedAt: localISO(2025, 3, 7, 15, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 7, 2, 0),
        endedAt: localISO(2025, 3, 7, 5, 0),
        type: "night",
        durationSeconds: 3 * 3600,
      }),
    ];

    const bars = buildDailySleepBars(sleeps, 7, now);
    const todayBar = bars[bars.length - 1];
    expect(todayBar.napHours).toBe(2);
    const mar6Bar = bars[bars.length - 2];
    expect(mar6Bar.nightHours).toBe(3);
  });

  it("uses interval union for overlapping daily bars", () => {
    const now = new Date(2025, 2, 8, 18, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 7, 10, 0),
        endedAt: localISO(2025, 3, 7, 11, 0),
        type: "nap",
        durationSeconds: 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 7, 10, 30),
        endedAt: localISO(2025, 3, 7, 11, 30),
        type: "nap",
        durationSeconds: 3600,
      }),
    ];

    const bars = buildDailySleepBars(sleeps, 7, now);

    expect(bars[bars.length - 1].napHours).toBe(1.5);
  });

  it("returns zero hours for days without sleep data", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const bars = buildDailySleepBars([], 7, now);
    bars.forEach((bar) => {
      expect(bar.nightHours).toBe(0);
      expect(bar.napHours).toBe(0);
    });
  });

  it("uses day number as label", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const bars = buildDailySleepBars([], 7, now);
    expect(bars[bars.length - 1].label).toBe("6");
  });

  it("includes dateKey in YYYY-MM-DD format", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const bars = buildDailySleepBars([], 7, now);
    expect(bars[bars.length - 1].dateKey).toBe("2025-03-06");
    for (const bar of bars) {
      expect(bar.dateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("excludes in-progress sleeps without endedAt", () => {
    const now = new Date(2025, 2, 7, 14, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 7, 10, 0),
        type: "nap",
      }),
    ];

    const bars = buildDailySleepBars(sleeps, 7, now);
    const todayBar = bars[bars.length - 1];
    expect(todayBar.napHours).toBe(0);
  });

  it("splits overnight sleep at dayStartHour between two sleep days", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 6, 22, 0),
        endedAt: localISO(2025, 3, 7, 8, 0),
        type: "night",
        durationSeconds: 10 * 3600,
      }),
    ];

    const bars = buildDailySleepBars(sleeps, 7, now);
    const mar6Bar = bars.find((b) => b.dateKey === "2025-03-06");
    const mar7Bar = bars.find((b) => b.dateKey === "2025-03-07");
    expect(mar6Bar).toBeDefined();
    expect(mar7Bar).toBeDefined();
    expect(mar6Bar!.nightHours).toBe(8);
    // The hours after day start still belong to the night sleep, not to a nap.
    expect(mar7Bar!.nightHours).toBe(2);
    expect(mar7Bar!.napHours).toBe(0);
  });
});

describe("bedtimeStdDevMinutes", () => {
  it("returns null when fewer than 2 bedtimes", () => {
    const now = new Date(2025, 2, 7, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 6, 21, 0),
        endedAt: localISO(2025, 3, 7, 7, 0),
        type: "night",
        durationSeconds: 10 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.bedtimeStdDevMinutes).toBeNull();
  });

  it("returns 0 when all bedtimes are the same", () => {
    const now = new Date(2025, 2, 8, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 6, 21, 0),
        endedAt: localISO(2025, 3, 7, 7, 0),
        type: "night",
        durationSeconds: 10 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 7, 21, 0),
        endedAt: localISO(2025, 3, 8, 7, 0),
        type: "night",
        durationSeconds: 10 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.bedtimeStdDevMinutes).toBe(0);
  });

  it("returns correct std dev for varying bedtimes", () => {
    const now = new Date(2025, 2, 9, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 7, 20, 0),
        endedAt: localISO(2025, 3, 8, 6, 0),
        type: "night",
        durationSeconds: 10 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 8, 22, 0),
        endedAt: localISO(2025, 3, 9, 6, 0),
        type: "night",
        durationSeconds: 8 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now);
    expect(result.bedtimeStdDevMinutes).not.toBeNull();
    expect(result.bedtimeStdDevMinutes).toBe(60);
  });

  it("handles bedtimes crossing midnight correctly", () => {
    const now = new Date(2025, 2, 9, 12, 0, 0);
    const sleeps = [
      makeSleep({
        startedAt: localISO(2025, 3, 7, 23, 30),
        endedAt: localISO(2025, 3, 8, 7, 0),
        type: "night",
        durationSeconds: 7.5 * 3600,
      }),
      makeSleep({
        startedAt: localISO(2025, 3, 9, 0, 30),
        endedAt: localISO(2025, 3, 9, 7, 0),
        type: "night",
        durationSeconds: 6.5 * 3600,
      }),
    ];

    const result = calculateSleepSummary(sleeps, 7, now, 6, 19);
    expect(result.bedtimeStdDevMinutes).not.toBeNull();
    expect(result.bedtimeStdDevMinutes).toBe(30);
  });

  it("returns null for empty sleeps", () => {
    const result = calculateSleepSummary([]);
    expect(result.bedtimeStdDevMinutes).toBeNull();
  });
});

describe("classifySleepByTimeRange", () => {
  it("returns nap when entirely during day hours", () => {
    const start = new Date(2025, 2, 5, 10, 0, 0);
    const end = new Date(2025, 2, 5, 11, 0, 0);
    expect(classifySleepByTimeRange(start, end, 6, 19)).toBe("nap");
  });

  it("returns night when entirely during night hours", () => {
    const start = new Date(2025, 2, 5, 21, 0, 0);
    const end = new Date(2025, 2, 5, 23, 0, 0);
    expect(classifySleepByTimeRange(start, end, 6, 19)).toBe("night");
  });

  it("switches to night when crossing boundary with other side >30min and larger", () => {
    const start = new Date(2025, 2, 5, 18, 45, 0);
    const end = new Date(2025, 2, 5, 20, 45, 0);
    expect(classifySleepByTimeRange(start, end, 6, 19)).toBe("night");
  });

  it("keeps start type when other side <30min", () => {
    const start = new Date(2025, 2, 5, 18, 45, 0);
    const end = new Date(2025, 2, 5, 19, 20, 0);
    expect(classifySleepByTimeRange(start, end, 6, 19)).toBe("nap");
  });

  it("keeps start type when other side >30min but smaller than start side", () => {
    const start = new Date(2025, 2, 5, 17, 0, 0);
    const end = new Date(2025, 2, 5, 19, 45, 0);
    expect(classifySleepByTimeRange(start, end, 6, 19)).toBe("nap");
  });
});

describe("getSleepDate", () => {
  it("returns previous day when before dayStartHour", () => {
    const at2am = new Date(2025, 2, 7, 2, 0, 0);
    const result = getSleepDate(at2am, 6);
    expect(result.getDate()).toBe(6);
    expect(result.getHours()).toBe(0);
    expect(result.getMinutes()).toBe(0);
  });

  it("returns same day when after dayStartHour", () => {
    const at7am = new Date(2025, 2, 7, 7, 0, 0);
    const result = getSleepDate(at7am, 6);
    expect(result.getDate()).toBe(7);
    expect(result.getHours()).toBe(0);
  });

  it("returns previous day at 5:59am", () => {
    const at559 = new Date(2025, 2, 7, 5, 59, 0);
    const result = getSleepDate(at559, 6);
    expect(result.getDate()).toBe(6);
  });

  it("returns same day at exactly 6:00am", () => {
    const at600 = new Date(2025, 2, 7, 6, 0, 0);
    const result = getSleepDate(at600, 6);
    expect(result.getDate()).toBe(7);
  });

  it("respects custom dayStartHour", () => {
    const at4am = new Date(2025, 2, 7, 4, 0, 0);
    expect(getSleepDate(at4am, 5).getDate()).toBe(6);
    expect(getSleepDate(at4am, 4).getDate()).toBe(7);
  });
});

describe("calculateSleepSummary by saved type", () => {
  // Finished days are 4 March to 10 March 2027, with a 7:00–20:00 day.
  const now = new Date(2027, 2, 11, 10, 0, 0);
  const sleep = (
    type: "nap" | "night",
    start: [number, number, number?],
    end: [number, number, number?]
  ) => {
    const startedAt = localISO(2027, 3, start[0], start[1], start[2] ?? 0);
    const endedAt = localISO(2027, 3, end[0], end[1], end[2] ?? 0);
    return makeSleep({
      type,
      startedAt,
      endedAt,
      durationSeconds: (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000,
    });
  };
  const summarize = (sleeps: StoredSleepEntry[], dayStartHour = 7, dayEndHour = 20) =>
    calculateSleepSummary(sleeps, 7, now, dayStartHour, dayEndHour);
  const row = (summary: ReturnType<typeof summarize>, day: number) =>
    summary.dailyOverview.find((r) => r.dateKey === `2027-03-${String(day).padStart(2, "0")}`)!;
  const clock = (date: Date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  const mondayNight = sleep("night", [9, 20], [10, 5, 30]);

  it("counts a morning sleep saved as night on the night before and as its wake time", () => {
    const summary = summarize([mondayNight, sleep("night", [10, 5, 55], [10, 8, 21])]);

    expect(row(summary, 9)).toMatchObject({ nightSeconds: 34200 + 8760, napSeconds: 0, napCount: 0 });
    expect(row(summary, 10)).toMatchObject({ nightSeconds: 0, napSeconds: 0, napCount: 0 });
    expect(summary.avgNapsPerDay).toBe(0);
    expect(summary.bedtimeTrend.map((p) => clock(p.time))).toEqual(["20:00"]);
    expect(summary.wakeTimeTrend.map((p) => clock(p.time))).toEqual(["8:21"]);
    expect(clock(summary.avgWakeTime!)).toBe("8:21");
    expect(summary.nightWakingsPerNight).toBe(1);
  });

  it("counts the same morning sleep saved as a nap on its own date without moving the wake time", () => {
    const summary = summarize([mondayNight, sleep("nap", [10, 5, 55], [10, 8, 21])]);

    expect(row(summary, 9)).toMatchObject({ nightSeconds: 34200, napSeconds: 0 });
    expect(row(summary, 10)).toMatchObject({ nightSeconds: 0, napSeconds: 8760, napCount: 1 });
    expect(summary.wakeTimeTrend.map((p) => clock(p.time))).toEqual(["5:30"]);
    expect(summary.nightWakingsPerNight).toBe(0);
    expect(summary.napSchedule).toEqual([]);
    expect(summary.napScheduleNappingDays).toBe(1);
  });

  it("gives a night sleep that started before the range no bedtime, wake time or waking", () => {
    const summary = summarize([sleep("night", [4, 5, 55], [4, 8, 21])]);

    expect(summary.bedtimeTrend).toEqual([]);
    expect(summary.wakeTimeTrend).toEqual([]);
    expect(summary.avgBedtime).toBeNull();
    expect(summary.avgWakeTime).toBeNull();
    expect(summary.nightWakingsPerNight).toBe(0);
    expect(row(summary, 4).nightSeconds).toBe(81 * 60);
  });

  it("keeps saved types when day start and day end change", () => {
    const sleeps = [sleep("night", [6, 13], [6, 14]), sleep("nap", [6, 21], [6, 22])];

    for (const [dayStartHour, dayEndHour] of [[7, 20], [9, 18], [5, 23]]) {
      const summary = summarize(sleeps, dayStartHour, dayEndHour);
      expect(row(summary, 6)).toMatchObject({ nightSeconds: 3600, napSeconds: 3600, napCount: 1 });
      expect(summary.avgNightSleepSeconds).toBe(3600);
      expect(summary.avgNapTimeSeconds).toBe(3600);
    }
  });

  it("gives joined overlapping sleeps the type of the earliest one", () => {
    const summary = summarize([sleep("night", [9, 20], [10, 6]), sleep("nap", [10, 5], [10, 6, 30])]);

    expect(row(summary, 9)).toMatchObject({ nightSeconds: 10.5 * 3600, napSeconds: 0, napCount: 0 });
    expect(row(summary, 10)).toMatchObject({ nightSeconds: 0, napSeconds: 0, napCount: 0 });
  });
});

describe("calculateSleepSummary daily overview", () => {
  const now = new Date(2026, 2, 11, 10, 0, 0);
  const sleep = (type: "nap" | "night", start: [number, number, number?], end: [number, number, number?]) =>
    makeSleep({
      type,
      startedAt: localISO(2026, 3, start[0], start[1], start[2] ?? 0),
      endedAt: localISO(2026, 3, end[0], end[1], end[2] ?? 0),
    });
  const zero = { napSeconds: 0, nightSeconds: 0, napCount: 0, totalSeconds: 0 };

  it("has one row per finished day, newest first, without today", () => {
    const summary = calculateSleepSummary(
      [
        sleep("nap", [9, 13], [9, 14, 30]),
        sleep("night", [9, 20], [10, 0, 30]),
        sleep("night", [10, 1], [10, 5]),
        sleep("nap", [10, 9], [10, 10]),
        sleep("nap", [10, 14], [10, 14, 45]),
        sleep("night", [10, 21], [11, 9]),
        sleep("nap", [11, 9, 30], [11, 9, 50]),
      ],
      7,
      now,
      7,
      20
    );

    expect(summary.dailyOverview.map((r) => r.dateKey)).toEqual([
      "2026-03-10", "2026-03-09", "2026-03-08", "2026-03-07", "2026-03-06", "2026-03-05", "2026-03-04",
    ]);
    expect(summary.dailyOverview[0]).toMatchObject({
      napSeconds: 105 * 60,
      nightSeconds: 10 * 3600,
      napCount: 2,
      totalSeconds: 105 * 60 + 10 * 3600,
    });
    expect(summary.dailyOverview[0].date).toEqual(new Date(2026, 2, 10, 12, 0, 0));
    expect(summary.dailyOverview[1]).toMatchObject({
      napSeconds: 90 * 60,
      nightSeconds: 8.5 * 3600,
      napCount: 1,
      totalSeconds: 90 * 60 + 8.5 * 3600,
    });
    expect(summary.dailyOverview[2]).toMatchObject(zero);
  });

  it.each([7, 14, 30])("has %i zero rows when only today has sleep", (days) => {
    const summary = calculateSleepSummary([sleep("nap", [11, 8], [11, 9])], days, now, 7, 20);

    expect(summary.dailyOverview).toHaveLength(days);
    expect(summary.dailyOverview[0].dateKey).toBe("2026-03-10");
    for (const overviewRow of summary.dailyOverview) expect(overviewRow).toMatchObject(zero);
  });
});

describe("calculateSleepSummary continued naps", () => {
  const now = new Date(2027, 2, 11, 10, 0, 0);
  type Clock = [number, number];
  const sleep = (type: "nap" | "night", start: Clock, end: Clock, day = 6, endDay = day) =>
    makeSleep({
      type,
      startedAt: localISO(2027, 3, day, start[0], start[1]),
      endedAt: localISO(2027, 3, endDay, end[0], end[1]),
    });
  const nap = (start: Clock, end: Clock, day = 6) => sleep("nap", start, end, day);
  const summarize = (sleeps: StoredSleepEntry[], napContinuationMinutes?: number) =>
    calculateSleepSummary(sleeps, 7, now, 7, 20, napContinuationMinutes);
  const row = (summary: ReturnType<typeof summarize>, day = 6) =>
    summary.dailyOverview.find((r) => r.dateKey === `2027-03-0${day}`)!;

  it.each([
    ["awake 10 min", [nap([13, 0], [13, 40]), nap([13, 50], [14, 30])], 1],
    ["awake exactly 25 min", [nap([13, 0], [13, 40]), nap([14, 5], [14, 30])], 1],
    ["awake 26 min", [nap([13, 0], [13, 40]), nap([14, 6], [14, 30])], 2],
    ["a chain of three", [nap([9, 0], [9, 30]), nap([9, 40], [10, 0]), nap([10, 10], [10, 40])], 1],
    ["a single 14 minute nap", [nap([15, 0], [15, 14])], 0],
    ["a single 15 minute nap", [nap([15, 0], [15, 15])], 1],
    ["two short sleeps spanning 21 minutes", [nap([15, 0], [15, 8]), nap([15, 13], [15, 21])], 1],
    ["a short nap followed by a night sleep", [nap([15, 0], [15, 10]), sleep("night", [15, 20], [16, 0])], 0],
  ])("counts %s", (_name, sleeps, expectedNaps) => {
    const summary = summarize(sleeps);
    const napSeconds = sleeps
      .filter((s) => s.type === "nap")
      .reduce((sum, s) => sum + (new Date(s.endedAt!).getTime() - new Date(s.startedAt).getTime()) / 1000, 0);

    expect(row(summary).napCount).toBe(expectedNaps);
    expect(summary.avgNapsPerDay).toBe(expectedNaps);
    expect(row(summary).napSeconds).toBe(napSeconds);
    expect(summary.avgNapTimeSeconds).toBe(napSeconds);
    expect(summary.nappingDays).toBe(1);
  });

  it("follows a nap continuation setting other than 25", () => {
    expect(row(summarize([nap([13, 0], [13, 40]), nap([13, 50], [14, 30])], 10)).napCount).toBe(1);
    expect(row(summarize([nap([13, 0], [13, 40]), nap([13, 51], [14, 30])], 10)).napCount).toBe(2);
    expect(row(summarize([nap([13, 0], [13, 40]), nap([14, 20], [14, 50])], 40)).napCount).toBe(1);
  });

  it("leaves a too-short nap out of the count and the average length but not out of the time", () => {
    const summary = summarize([
      nap([9, 0], [10, 0]),
      nap([12, 0], [13, 0]),
      nap([15, 0], [15, 10]),
      sleep("night", [20, 0], [6, 0], 6, 7),
    ]);

    expect(row(summary)).toMatchObject({
      napCount: 2,
      napSeconds: 130 * 60,
      nightSeconds: 10 * 3600,
      totalSeconds: 130 * 60 + 10 * 3600,
    });
    expect(summary.avgNapsPerDay).toBe(2);
    expect(summary.avgNapTimeSeconds).toBe(130 * 60);
    expect(summary.avgNapDurationSeconds).toBe(60 * 60);
  });

  it("measures a joined nap's length by its asleep time, without the awake gap", () => {
    const summary = summarize([nap([13, 0], [13, 40]), nap([13, 50], [14, 30])]);

    expect(summary.avgNapDurationSeconds).toBe(80 * 60);
    expect(row(summary).totalSeconds).toBe(80 * 60);
  });

  it("builds the nap schedule from counted, joined naps", () => {
    const summary = summarize([
      ...[5, 6, 7].flatMap((day) => [
        nap([7, 30], [7, 40], day),
        nap([9, 0], [9, 30], day),
        nap([9, 40], [10, 0], day),
        nap([13, 0], [14, 0], day),
      ]),
      nap([15, 0], [15, 10], 8),
    ]);

    expect(summary.napSchedule).toMatchObject([
      { ordinal: 1, avgDurationSeconds: 50 * 60, occurrenceCount: 3 },
      { ordinal: 2, avgDurationSeconds: 60 * 60, occurrenceCount: 3 },
    ]);
    expect(summary.napSchedule[0].avgStartTime.getHours()).toBe(9);
    expect(summary.napSchedule[0].avgStartTime.getMinutes()).toBe(0);
    expect(summary.napScheduleNappingDays).toBe(3);
    expect(summary.nappingDays).toBe(4);
  });

  it("counts a joined nap on the date its first sleep started", () => {
    const summary = summarize([
      sleep("nap", [23, 40], [23, 58], 6),
      sleep("nap", [0, 5], [0, 40], 7),
    ]);

    expect(row(summary, 6)).toMatchObject({ napCount: 1, napSeconds: 18 * 60 });
    expect(row(summary, 7)).toMatchObject({ napCount: 0, napSeconds: 35 * 60 });
  });
});
