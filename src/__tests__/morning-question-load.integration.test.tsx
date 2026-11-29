import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, render, waitFor } from "@testing-library/react-native";
import React from "react";
import { SleepProvider, useSleep } from "@/contexts/sleep-context";
import type { StoredSleepEntry } from "@/services/sleep-storage";

let mockSelectedBaby: { id: string; name: string; birthDate?: string } = { id: "baby-a", name: "Baby A" };
let mockAuthUser: { id: string; householdId: string; displayName?: string } | null = null;
const mockRemoveLock = jest.fn();
const mockForegroundLoaders = new Map<string, () => Promise<void>>();
const mockRegisterForegroundRefreshLoader = jest.fn(
  (key: string, loader: () => Promise<void>) => {
    mockForegroundLoaders.set(key, loader);
    return jest.fn();
  }
);
const mockSupabaseFrom = jest.fn();

jest.mock("@/services/supabase", () => ({
  supabase: {
    auth: {
      onAuthStateChange: jest.fn(),
      getSession: async () => ({
        data: { session: mockAuthUser ? { user: { id: mockAuthUser.id } } : null },
        error: null,
      }),
    },
    from: (table: string) => mockSupabaseFrom(table),
  },
}));

jest.mock("@/contexts/baby-context", () => ({
  useBaby: () => ({ selectedBaby: mockSelectedBaby }),
}));

jest.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: mockAuthUser }),
}));

jest.mock("@/contexts/sync-context", () => ({
  useSync: () => ({
    foregroundRefreshKey: 0,
    subscribeToRemoteChanges: jest.fn(() => jest.fn()),
    registerForegroundRefreshLoader: mockRegisterForegroundRefreshLoader,
  }),
}));

jest.mock("@/contexts/active-timers-context", () => ({
  useActiveTimers: () => ({ removeLock: mockRemoveLock }),
}));

jest.mock("@/services/sync", () => ({
  tombstonedId: jest.fn(() => null),
  upsertById: <T extends { id: string }>(items: T[], incoming: T) => {
    const index = items.findIndex(item => item.id === incoming.id);
    return index < 0
      ? [...items, incoming]
      : items.map(item => item.id === incoming.id ? incoming : item);
  },
}));

jest.mock("@/services/activity-sync-service", () => ({
  fetchFeedingsFromDatabase: jest.fn(),
  createFeedingInDatabase: jest.fn(),
  updateFeedingInDatabase: jest.fn(),
  deleteFeedingFromDatabase: jest.fn(),
  fetchSleepFromDatabase: jest.fn(),
  createSleepInDatabase: jest.fn(),
  updateSleepInDatabase: jest.fn(),
  deleteSleepFromDatabase: jest.fn(),
  fetchDiapersFromDatabase: jest.fn(),
  createDiaperInDatabase: jest.fn(),
  updateDiaperInDatabase: jest.fn(),
  deleteDiaperFromDatabase: jest.fn(),
  fetchPumpingFromDatabase: jest.fn(),
  createPumpingInDatabase: jest.fn(),
  updatePumpingInDatabase: jest.fn(),
  deletePumpingFromDatabase: jest.fn(),
  fetchTummyTimeFromDatabase: jest.fn(),
  createTummyTimeInDatabase: jest.fn(),
  updateTummyTimeInDatabase: jest.fn(),
  deleteTummyTimeFromDatabase: jest.fn(),
}));

jest.mock("@/services/active-timer-service", () => {
  const actual = jest.requireActual("@/services/active-timer-service");
  return {
    ...actual,
    acquireTimerLock: jest.fn(),
    releaseTimerLock: jest.fn(),
    releaseTimerLockDurably: jest.fn(),
    updateTimerData: jest.fn(),
    getActiveTimerLock: jest.fn(),
    queuePendingLockRelease: jest.fn(),
  };
});

jest.mock("@/services/live-activity-service", () => {
  const { calculateRunningTimerSeconds } = jest.requireActual("@/utils/timer-duration");
  const pauseTimerLiveActivity = jest.fn();
  const resumeTimerLiveActivity = jest.fn();
  return {
    startTimerLiveActivity: jest.fn(),
    endTimerLiveActivity: jest.fn(),
    endLiveActivityByType: jest.fn(),
    updateTimerLiveActivity: jest.fn(),
    isLiveActivityRunningWithTimeout: jest.fn(),
    pauseTimerLiveActivity,
    resumeTimerLiveActivity,
    // Mirrors the service so assertions can read the seconds each call shows.
    syncTimerLiveActivityPause: jest.fn(
      (activityId: string, activityType: string, timer: { isPaused: boolean }, now?: Date) => {
        const seconds = calculateRunningTimerSeconds(timer, activityType, now);
        return timer.isPaused
          ? pauseTimerLiveActivity(activityId, seconds)
          : resumeTimerLiveActivity(activityId, seconds);
      }
    ),
  };
});

jest.mock("@/services/timer-stop-coordinator", () => ({
  isPendingStopForTimer: jest.fn(() => false),
  isTimerRestoreObsolete: jest.fn(() => false),
  readPendingTimerStop: jest.fn(() => Promise.resolve(null)),
}));

jest.mock("@/services/push-token-service", () => ({
  fetchWakeWindowPreference: jest.fn(),
  upsertWakeWindowPreference: jest.fn(),
}));

jest.mock("@/services/activity-goal-service", () => ({
  fetchActivityGoal: jest.fn(),
  upsertActivityGoal: jest.fn(),
}));


function at(day: number, hour: number, minute = 0): string {
  return new Date(2026, 10, day, hour, minute).toISOString();
}

function sleepEntry(id: string, startedAt: string, endedAt: string): StoredSleepEntry {
  return {
    id,
    babyId: "baby-a",
    type: "night",
    startedAt,
    endedAt,
    durationSeconds: (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000,
    morningClassification: "automatic",
    morningClassificationVersion: 1,
    createdAt: startedAt,
    updatedAt: endedAt,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(resolver => { resolve = resolver; });
  return { promise, resolve };
}

const pendingCounts: number[] = [];
let latestSleep: ReturnType<typeof useSleep> | null = null;

function PendingProbe() {
  latestSleep = useSleep();
  pendingCounts.push(latestSleep.pendingMorningConfirmations.length);
  return null;
}

function renderProvider() {
  return render(
    <SleepProvider>
      <PendingProbe />
    </SleepProvider>
  );
}

const activitySync = jest.requireMock("@/services/activity-sync-service") as Record<string, jest.Mock>;
const goals = jest.requireMock("@/services/activity-goal-service") as Record<string, jest.Mock>;
const push = jest.requireMock("@/services/push-token-service") as Record<string, jest.Mock>;

describe("morning question while the sleep settings load", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    pendingCounts.length = 0;
    latestSleep = null;
    mockForegroundLoaders.clear();
    mockSelectedBaby = {
      id: "baby-a",
      name: "Baby A",
      birthDate: new Date(2026, 9, 20).toISOString(),
    };
    mockAuthUser = { id: "user-a", householdId: "household-a" };
    mockSupabaseFrom.mockImplementation(() => {
      const result = Promise.resolve({ data: [], error: null });
      const query = {
        select: jest.fn(() => query),
        eq: jest.fn(() => query),
        maybeSingle: async () => ({ data: null, error: null }),
        then: result.then.bind(result),
      };
      return query;
    });
    goals.fetchActivityGoal.mockResolvedValue({ data: null });
    await AsyncStorage.clear();
  });

  it("never shows a question that the baby's own settings do not ask", async () => {
    // With a 07:00 day start the 04:00 sleep is the night itself. Under the
    // stand-in 06:00 day start it would look like a sleep needing an answer.
    activitySync.fetchSleepFromDatabase.mockResolvedValue([
      sleepEntry("night", at(19, 19), at(20, 3, 30)),
      sleepEntry("after-feed", at(20, 4), at(20, 6, 45)),
    ]);
    const preference = deferred<{ data: unknown }>();
    push.fetchWakeWindowPreference.mockReturnValue(preference.promise);

    const view = renderProvider();
    await waitFor(() => expect(push.fetchWakeWindowPreference).toHaveBeenCalled());

    await act(async () => {
      preference.resolve({
        data: {
          source: "age_based",
          enabled: true,
          nap_count: 4,
          wake_window_slots: [],
          day_start_hour: 7,
          day_end_hour: 19,
          nap_continuation_minutes: 20,
          drift_dismissed: null,
        },
      });
      await preference.promise;
    });
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("ready"));

    expect(pendingCounts.some(count => count > 0)).toBe(false);
    view.unmount();
  });

  it("still asks once loading finishes for a baby with no birth date and no saved settings", async () => {
    mockSelectedBaby = { id: "baby-a", name: "Baby A" };
    // Under the stand-in 06:00 day start, the 04:00 sleep starts 30 minutes
    // after the night ended, so it needs an answer.
    activitySync.fetchSleepFromDatabase.mockResolvedValue([
      sleepEntry("night", at(19, 19), at(20, 3, 30)),
      sleepEntry("after-feed", at(20, 4), at(20, 5, 30)),
    ]);
    push.fetchWakeWindowPreference.mockResolvedValue({ data: null });

    const view = renderProvider();
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("ready"));

    expect(latestSleep?.wakeWindowConfig).toBeNull();
    expect(latestSleep?.pendingMorningConfirmations.map(sleep => sleep.id)).toEqual([
      "after-feed",
    ]);
    view.unmount();
  });
  it("keeps a real question on screen while the app refreshes in the background", async () => {
    mockSelectedBaby = { id: "baby-a", name: "Baby A" };
    activitySync.fetchSleepFromDatabase.mockResolvedValue([
      sleepEntry("night", at(19, 19), at(20, 3, 30)),
      sleepEntry("after-feed", at(20, 4), at(20, 5, 30)),
    ]);
    push.fetchWakeWindowPreference.mockResolvedValue({ data: null });

    const view = renderProvider();
    await waitFor(() => expect(latestSleep?.pendingMorningConfirmations).toHaveLength(1));

    const refreshedPreference = deferred<{ data: unknown }>();
    push.fetchWakeWindowPreference.mockReturnValue(refreshedPreference.promise);
    pendingCounts.length = 0;
    let refresh!: Promise<void>;
    act(() => {
      refresh = mockForegroundLoaders.get("sleep_sessions")!();
    });
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("loading"));

    await act(async () => {
      refreshedPreference.resolve({ data: null });
      await refresh;
    });

    expect(pendingCounts.length).toBeGreaterThan(0);
    expect(pendingCounts.every(count => count === 1)).toBe(true);
    view.unmount();
  });
});
