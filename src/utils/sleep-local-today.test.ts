import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SleepStorageService } from "@/services/sleep-storage";
import { computeSleepModel, type ProcessedSleep } from "./sleepPredictions";

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => store.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => void store.set(key, value)),
    removeItem: vi.fn(async (key: string) => void store.delete(key)),
  },
}));

const PICK_KEY = "@sleep_prediction_selected_nap_count:baby-1";

const zones = [
  { zone: "Pacific/Kiritimati", offsetMinutes: -14 * 60 },
  { zone: "Pacific/Auckland", offsetMinutes: -13 * 60 },
  { zone: "Australia/Sydney", offsetMinutes: -11 * 60 },
  { zone: "Asia/Kolkata", offsetMinutes: -330 },
  { zone: "UTC", offsetMinutes: 0 },
  { zone: "America/Los_Angeles", offsetMinutes: 8 * 60 },
  { zone: "Pacific/Pago_Pago", offsetMinutes: 11 * 60 },
];

const TODAY = 20;

function at(day: number, hour: number, minute = 0): Date {
  return new Date(2026, 0, day, hour, minute);
}

function sleep(startedAt: Date, endedAt: Date): ProcessedSleep {
  return {
    startedAt,
    endedAt,
    durationMinutes: (endedAt.getTime() - startedAt.getTime()) / 60_000,
  };
}

/** A night ending at 07:00, then hour-long naps from 09:00 on. */
function dayWithNaps(day: number, napCount: number): ProcessedSleep[] {
  return [
    sleep(at(day - 1, 20), at(day, 7)),
    ...Array.from({ length: napCount }, (_, i) =>
      sleep(at(day, 9 + i * 3), at(day, 10 + i * 3))
    ),
  ];
}

describe.each(zones)("today in $zone", ({ zone, offsetMinutes }) => {
  const originalZone = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = zone;
    store.clear();
    vi.useFakeTimers();
    expect(at(TODAY, 12).getTimezoneOffset()).toBe(offsetMinutes);
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  it.each([1, 8, 12, 17, 23])(
    "leaves only the local day out of the learned nap counts at %i:30",
    (hour) => {
      vi.setSystemTime(at(TODAY, hour, 30));
      const history = [
        ...dayWithNaps(TODAY - 3, 3),
        ...dayWithNaps(TODAY - 2, 3),
        ...dayWithNaps(TODAY - 1, 3),
        ...dayWithNaps(TODAY, 2),
      ];

      const model = computeSleepModel(history, 6, 19, 8);

      expect(model?.napCountDistribution).toEqual({ 3: 3 });
    }
  );

  it("keeps a picked nap count for the whole local day and drops it at local midnight", async () => {
    vi.setSystemTime(at(TODAY, 0, 5));
    await SleepStorageService.setSelectedNapCount("baby-1", 3);

    for (const hour of [1, 8, 12, 17, 23]) {
      vi.setSystemTime(at(TODAY, hour, 55));
      expect(await SleepStorageService.getSelectedNapCount("baby-1")).toBe(3);
    }
    vi.setSystemTime(at(TODAY + 1, 0, 5));
    expect(await SleepStorageService.getSelectedNapCount("baby-1")).toBeNull();
  });

  it("does not carry a pick made late in the evening into the next day", async () => {
    vi.setSystemTime(at(TODAY, 23, 50));
    await SleepStorageService.setSelectedNapCount("baby-1", 3);

    vi.setSystemTime(at(TODAY + 1, 7));
    expect(await SleepStorageService.getSelectedNapCount("baby-1")).toBeNull();
  });

  it("keeps a pick the previous app version saved a moment before the update", async () => {
    for (const hour of [0, 8, 12, 17, 23]) {
      vi.setSystemTime(at(TODAY, hour, 10));
      // The previous version saved the UTC date under "date".
      store.set(
        PICK_KEY,
        JSON.stringify({ count: 4, date: new Date().toISOString().slice(0, 10) })
      );
      vi.setSystemTime(at(TODAY, hour, 11));
      expect(await SleepStorageService.getSelectedNapCount("baby-1")).toBe(4);
    }
  });

  it("drops a pick the previous app version saved two days ago", async () => {
    vi.setSystemTime(at(TODAY - 2, 12));
    store.set(
      PICK_KEY,
      JSON.stringify({ count: 4, date: new Date().toISOString().slice(0, 10) })
    );
    vi.setSystemTime(at(TODAY, 12));
    expect(await SleepStorageService.getSelectedNapCount("baby-1")).toBeNull();
  });
});
