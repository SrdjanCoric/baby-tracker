import { describe, expect, it } from "vitest";

import type { StoredSleepEntry } from "@/services/sleep-storage";
import type { SleepPredictionModel } from "@/utils/sleepPredictions";
import { withoutSleepsInsideOthers } from "./sleep-intervals";
import { deriveSleepPredictionPresentation } from "./sleep-prediction-presentation";

const model: SleepPredictionModel = {
  primaryNapCount: 3,
  secondaryNapCount: null,
  startRelativeWakeWindows: { "0": 90, "1": 120, "2": 150 },
  penultimateWakeWindow: 150,
  bedtimeWakeWindow: 120,
  medianNapDuration: 60,
  napCountDistribution: { 3: 7 },
  medianBedtimeStart: 19,
};

function sleep(
  id: string,
  type: "nap" | "night",
  startedAt: string,
  endedAt: string
): StoredSleepEntry {
  return {
    id,
    babyId: "baby-1",
    type,
    startedAt,
    endedAt,
    durationSeconds:
      (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000,
    createdAt: startedAt,
    updatedAt: endedAt,
  };
}

function derive(overrides: Partial<Parameters<typeof deriveSleepPredictionPresentation>[0]> = {}) {
  return deriveSleepPredictionPresentation({
    hasSelectedBaby: true,
    birthDate: "2025-12-01",
    predictionBannerDismissed: false,
    wakeWindowConfig: {
      enabled: true,
      napCount: 3,
      slots: [],
      source: "age_based",
      dayStartHour: 6,
      dayEndHour: 19,
      dayBoundariesConfigured: true,
      napContinuationMinutes: 25,
    },
    isComputingModel: false,
    activeSleepType: null,
    sleeps: [
      sleep("night", "night", "2026-08-13T22:00:00.000Z", "2026-08-14T06:30:00.000Z"),
      sleep("nap", "nap", "2026-08-14T08:15:00.000Z", "2026-08-14T09:00:00.000Z"),
    ],
    model,
    qualifyingDayCount: 5,
    hasPendingMorningConfirmation: false,
    selectedNapCount: 3,
    selectedNapCountLoaded: true,
    completedNapsToday: 1,
    now: new Date("2026-08-14T10:00:00.000Z"),
    ...overrides,
  });
}

describe("sleep prediction presentation", () => {
  it("opens the nighttime zone 30 minutes before the learned bedtime", () => {
    const result = derive({
      sleeps: [],
      model: { ...model, medianBedtimeStart: 19.5 },
      qualifyingDayCount: 0,
      now: new Date(2026, 7, 14, 18, 30),
    });

    expect(result.cardState).toBe("track_sleep");
  });

  it("publishes one next-nap timestamp from the same prediction result used by the app", () => {
    const result = derive();

    expect(result.cardState).toBe("prediction");
    expect(result.widgetState).toEqual({
      state: "nextNap",
      predictedAt: result.prediction?.predictedTime.toISOString(),
    });
  });

  it("replaces the cached timestamp when an edited sleep changes the latest wake time", () => {
    const before = derive();
    const after = derive({
      sleeps: [
        sleep("night", "night", "2026-08-13T22:00:00.000Z", "2026-08-14T06:30:00.000Z"),
        sleep("nap", "nap", "2026-08-14T08:30:00.000Z", "2026-08-14T09:15:00.000Z"),
      ],
    });

    expect(after.widgetState).not.toEqual(before.widgetState);
    expect(after.widgetState).toEqual({
      state: "nextNap",
      predictedAt: after.prediction?.predictedTime.toISOString(),
    });
  });

  it("publishes bedtime when the shared predictor selects bedtime", () => {
    const result = derive({
      sleeps: [
        sleep("night", "night", "2026-08-13T22:00:00.000Z", "2026-08-14T06:30:00.000Z"),
        sleep("late-nap", "nap", "2026-08-14T16:00:00.000Z", "2026-08-14T17:00:00.000Z"),
      ],
      selectedNapCount: 1,
      completedNapsToday: 1,
      now: new Date("2026-08-14T17:15:00.000Z"),
    });

    expect(result.widgetState.state).toBe("bedtime");
  });

  it("publishes nighttime when an app bedtime prediction becomes overdue", () => {
    const result = derive({
      sleeps: [
        sleep("night", "night", "2026-08-13T22:00:00.000Z", "2026-08-14T06:30:00.000Z"),
        sleep("late-nap", "nap", "2026-08-14T16:00:00.000Z", "2026-08-14T17:00:00.000Z"),
      ],
      selectedNapCount: 1,
      completedNapsToday: 1,
      now: new Date(2026, 7, 14, 21, 15),
    });

    expect(result.effectiveCardState).toBe("nighttime");
    expect(result.widgetState).toMatchObject({ state: "nighttime" });
  });

  it("publishes nighttime exactly when the app presentation resolves nighttime", () => {
    const result = derive({
      sleeps: [],
      model: null,
      now: new Date("2026-08-14T00:30:00.000Z"),
    });

    expect(result.cardState).toBe("nighttime");
    expect(result.widgetState).toMatchObject({ state: "nighttime" });
  });

  it("expires an early-morning nighttime at this morning's threshold", () => {
    const result = derive({
      sleeps: [],
      model: null,
      now: new Date(2026, 7, 14, 1, 30),
    });

    expect(result.widgetState).toEqual({
      state: "nighttime",
      // Day start 06:00, so the morning threshold is 02:57 the same day.
      validUntil: new Date(2026, 7, 14, 2, 57).toISOString(),
    });
  });

  it("expires an evening nighttime at the next morning's threshold", () => {
    const result = derive({
      sleeps: [],
      model: { ...model, medianBedtimeStart: 19.5 },
      qualifyingDayCount: 0,
      now: new Date(2026, 7, 14, 21, 0),
    });

    expect(result.widgetState).toEqual({
      state: "nighttime",
      validUntil: new Date(2026, 7, 15, 2, 57).toISOString(),
    });
  });

  it("publishes blank when the app cannot present a prediction", () => {
    const result = derive({
      sleeps: [],
      model: null,
      qualifyingDayCount: 0,
      now: new Date("2026-08-14T10:00:00.000Z"),
    });

    expect(result.cardState).toBe("track_sleep");
    expect(result.widgetState).toEqual({ state: "blank" });
  });

  it("still needs a clock refresh while the payload is blank but the zone can open", () => {
    const result = derive({
      sleeps: [],
      model: null,
      qualifyingDayCount: 0,
      now: new Date(2026, 7, 14, 18, 0),
    });

    expect(result.widgetState).toEqual({ state: "blank" });
    expect(result.needsClockRefresh).toBe(true);
  });

  it("needs no clock refresh while the card is waiting on setup or a running sleep", () => {
    expect(derive({ wakeWindowConfig: null }).needsClockRefresh).toBe(false);
    expect(derive({ activeSleepType: "nap" }).needsClockRefresh).toBe(false);
  });

  describe("a sleep saved inside another sleep", () => {
    const local = (day: number, hour: number, minute = 0) =>
      new Date(2026, 7, day, hour, minute).toISOString();
    const night = sleep("night", "night", local(13, 19, 30), local(14, 6, 30));
    const morning = { completedNapsToday: 0, now: new Date(2026, 7, 14, 6, 40) };

    it.each([
      ["a night waking after midnight", sleep("waking", "night", local(14, 1), local(14, 1, 20))],
      ["a night waking before midnight", sleep("waking", "night", local(13, 22, 30), local(13, 22, 50))],
      ["a nap saved inside the night", sleep("waking", "nap", local(14, 2), local(14, 2, 30))],
    ])("predicts from the morning wake-up, not from %s", (_name, inside) => {
      const withInside = derive({ ...morning, sleeps: [night, inside] });
      const nightOnly = derive({ ...morning, sleeps: [night] });

      expect(withInside.effectiveCardState).toBe("prediction");
      expect(withInside.isOverdue).toBe(false);
      expect(withInside.prediction?.type).toBe("nap");
      expect(withInside.prediction?.predictedTime).toEqual(new Date(2026, 7, 14, 8, 0));
      expect(withInside).toEqual(nightOnly);
    });

    it("never changes a prediction when an entry inside another sleep is added", () => {
      const days = [
        { sleeps: [night, sleep("nap", "nap", local(14, 8), local(14, 9, 30))], now: new Date(2026, 7, 14, 10), completedNapsToday: 1 },
        { sleeps: [night, sleep("nap", "nap", local(14, 8), local(14, 8, 15))], now: new Date(2026, 7, 14, 9), completedNapsToday: 1 },
        { sleeps: [night], now: new Date(2026, 7, 14, 17, 30), completedNapsToday: 3 },
      ];
      for (const day of days) {
        const longest = day.sleeps[day.sleeps.length - 1];
        const start = new Date(longest.startedAt).getTime();
        const end = new Date(longest.endedAt!).getTime();
        const inside = sleep(
          "inside",
          "nap",
          new Date(start + (end - start) / 3).toISOString(),
          new Date(start + (end - start) / 2).toISOString()
        );
        expect(derive({ ...day, sleeps: [...day.sleeps, inside] })).toEqual(derive(day));
      }
    });

    it("keeps exact duplicates, partial overlaps and a running sleep", () => {
      const nap = sleep("nap", "nap", local(14, 8), local(14, 9));
      const duplicate = { ...nap, id: "duplicate" };
      const overlapping = sleep("overlap", "nap", local(14, 8, 30), local(14, 9, 30));
      const running = { ...sleep("running", "nap", local(14, 8, 10), local(14, 8, 20)), endedAt: undefined };
      const inside = sleep("inside", "nap", local(14, 8, 10), local(14, 8, 20));

      expect(
        withoutSleepsInsideOthers([nap, duplicate, overlapping, running, inside]).map((entry) => entry.id)
      ).toEqual(["nap", "duplicate", "overlap", "running"]);
    });
  });
});
