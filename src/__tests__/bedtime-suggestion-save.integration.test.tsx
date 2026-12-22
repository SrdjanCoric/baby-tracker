import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, render, waitFor } from "@testing-library/react-native";
import React from "react";
import { SleepProvider, useSleep } from "@/contexts/sleep-context";
import { SleepStorageService, type StoredSleepEntry } from "@/services/sleep-storage";

const mockBaby = { id: "baby-a", name: "Baby A", birthDate: new Date(2026, 1, 10).toISOString() };
const mockUser = { id: "user-a", householdId: "household-a" };

type PreferenceRow = Record<string, unknown> & {
  day_start_hour: number;
  day_end_hour: number;
};
let mockServerRow: PreferenceRow | null = null;
const mockRefused: PreferenceRow[] = [];

jest.mock("@/services/supabase", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: mockUser } }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mockServerRow, error: null }) }) }),
      // Both hours are whole-number columns, and Postgres refuses anything else.
      upsert: async (row: PreferenceRow) => {
        if (!Number.isInteger(row.day_start_hour) || !Number.isInteger(row.day_end_hour)) {
          mockRefused.push(row);
          return { error: { message: "invalid input syntax for type integer" } };
        }
        mockServerRow = row;
        return { error: null };
      },
    }),
  },
}));
jest.mock("@/contexts/baby-context", () => ({ useBaby: () => ({ selectedBaby: mockBaby }) }));
jest.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock("@/contexts/sync-context", () => {
  // One object for every render, or the provider's effects never settle.
  const sync = {
    foregroundRefreshKey: 0,
    subscribeToRemoteChanges: () => () => {},
    registerForegroundRefreshLoader: () => () => {},
  };
  return { useSync: () => sync };
});
jest.mock("@/contexts/active-timers-context", () => {
  const timers = { removeLock: jest.fn() };
  return { useActiveTimers: () => timers };
});
jest.mock("@/services/activity-sync-service", () => ({ fetchSleepFromDatabase: jest.fn() }));
jest.mock("@/services/activity-goal-service", () => ({
  fetchActivityGoal: async () => ({ data: null }),
  upsertActivityGoal: jest.fn(),
}));
jest.mock("@/services/active-timer-service", () => ({
  ...jest.requireActual("@/services/active-timer-service"),
  getActiveTimerLock: jest.fn(),
}));
jest.mock("@/services/live-activity-service", () => ({ endLiveActivityByType: jest.fn() }));
jest.mock("@/services/timer-stop-coordinator", () => ({
  isPendingStopForTimer: () => false,
  isTimerRestoreObsolete: () => false,
  readPendingTimerStop: async () => null,
}));

const { fetchSleepFromDatabase } = jest.requireMock("@/services/activity-sync-service") as {
  fetchSleepFromDatabase: jest.Mock;
};

/** Seven days with two naps, the same bedtime and the same wake, up to this morning. */
function history(bedtime: number, wake = 7): StoredSleepEntry[] {
  const at = (day: number, hour: number) =>
    new Date(2026, 10, day, Math.floor(hour), Math.round((hour % 1) * 60)).toISOString();
  const entry = (startedAt: string, endedAt: string, type: "nap" | "night"): StoredSleepEntry => ({
    id: startedAt,
    babyId: mockBaby.id,
    type,
    startedAt,
    endedAt,
    durationSeconds: (Date.parse(endedAt) - Date.parse(startedAt)) / 1000,
    morningClassification: "automatic",
    morningClassificationVersion: 1,
    createdAt: startedAt,
    updatedAt: endedAt,
  });
  return [12, 13, 14, 15, 16, 17, 18, 19].flatMap((day) => [
    entry(at(day, bedtime), at(day + 1, wake), "night"),
    ...(day > 12
      ? [entry(at(day, wake + 3), at(day, wake + 4), "nap"), entry(at(day, wake + 7), at(day, wake + 8), "nap")]
      : []),
  ]);
}

function serverRow(changes: Partial<PreferenceRow> = {}): PreferenceRow {
  return {
    baby_id: mockBaby.id,
    enabled: false,
    nap_count: 2,
    wake_window_slots: [],
    source: "age_based",
    day_start_hour: 7,
    day_end_hour: 19,
    nap_continuation_minutes: 25,
    timezone: null,
    drift_dismissed: null,
    ...changes,
  };
}

let sleep: ReturnType<typeof useSleep>;
function Probe() {
  sleep = useSleep();
  return null;
}

async function openApp() {
  const view = render(<SleepProvider><Probe /></SleepProvider>);
  await waitFor(() => expect(sleep.babyBinding.status).toBe("ready"));
  await waitFor(() => expect(sleep.qualifyingDayCount).toBeGreaterThanOrEqual(5));
  return view;
}

describe("saving a suggested bedtime or morning", () => {
  beforeEach(async () => {
    jest.useFakeTimers({
      now: new Date(2026, 10, 20, 8, 0),
      doNotFake: ["setTimeout", "setInterval", "setImmediate", "nextTick", "queueMicrotask", "performance"],
    });
    mockServerRow = serverRow();
    mockRefused.length = 0;
    await AsyncStorage.clear();
  });
  afterEach(() => jest.useRealTimers());

  it.each([
    { name: "bedtime of 20:30", bedtime: 20.5, wake: 7, start: 7, saved: { day_start_hour: 7, day_end_hour: 21 } },
    { name: "morning of 06:30", bedtime: 19, wake: 6.5, start: 9, saved: { day_start_hour: 7, day_end_hour: 19 } },
  ])("keeps an accepted $name after a reload", async ({ bedtime, wake, start, saved }) => {
    mockServerRow = serverRow({ day_start_hour: start });
    fetchSleepFromDatabase.mockResolvedValue(history(bedtime, wake));
    const first = await openApp();
    expect(sleep.driftDetection).not.toBeNull();

    await act(() => sleep.acceptDrift());

    expect(mockRefused).toEqual([]);
    expect(mockServerRow).toMatchObject(saved);
    first.unmount();

    const second = await openApp();
    expect(sleep.wakeWindowConfig).toMatchObject({
      dayStartHour: saved.day_start_hour,
      dayEndHour: saved.day_end_hour,
    });
    expect(sleep.driftDetection).toBeNull();
    second.unmount();
  });

  it("does not bring back a half-hour suggestion dismissed in an earlier version", async () => {
    mockServerRow = serverRow({ drift_dismissed: { type: "bedtime", suggestedHour: 20.5 } });
    fetchSleepFromDatabase.mockResolvedValue(history(20.4));

    const view = await openApp();

    expect(sleep.driftDetection).toBeNull();
    view.unmount();
  });

  it("keeps a dismissal when the usual bedtime moves across the half hour", async () => {
    fetchSleepFromDatabase.mockResolvedValue(history(20.55));
    const first = await openApp();
    expect(sleep.driftDetection?.suggestedHour).toBe(21);
    await act(() => sleep.dismissDrift());
    first.unmount();

    fetchSleepFromDatabase.mockResolvedValue(history(20.45));
    const second = await openApp();
    expect(sleep.driftDetection).toBeNull();
    second.unmount();
  });

  it("saves a whole hour for a phone that still holds a half hour", async () => {
    mockServerRow = null;
    await SleepStorageService.setWakeWindowConfig(mockBaby.id, {
      enabled: false,
      napCount: 2,
      slots: [],
      source: "age_based",
      dayStartHour: 6.4,
      dayEndHour: 23.5,
    });
    fetchSleepFromDatabase.mockResolvedValue(history(23));
    const view = await openApp();

    await act(() => sleep.setNapContinuationMinutes(30));

    expect(mockRefused).toEqual([]);
    expect(mockServerRow).toMatchObject({
      day_start_hour: 6,
      day_end_hour: 23,
      nap_continuation_minutes: 30,
    });
    view.unmount();
  });
});
