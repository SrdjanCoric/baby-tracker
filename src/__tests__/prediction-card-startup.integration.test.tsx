import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { SleepProvider, useSleep } from "@/contexts/sleep-context";
import { SleepPredictionCard } from "@/components/SleepPredictionCard";
import { BabyStorageService } from "@/services/baby-storage";
import { SleepStorageService } from "@/services/sleep-storage";

let mockSelectedBaby: { id: string; name: string; birthDate?: string } | null = null;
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
  useActiveTimers: () => ({ removeLock: mockRemoveLock, getLockForActivity: () => null }),
}));

jest.mock("@/contexts", () => ({
  useBaby: () => ({ selectedBaby: mockSelectedBaby }),
  useSleep: () => jest.requireActual("@/contexts/sleep-context").useSleep(),
}));

jest.mock("@/contexts/time-format-context", () => ({
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => undefined },
  useTranslation: () => ({ t: (key: string) => key }),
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

const activitySync = jest.requireMock("@/services/activity-sync-service") as Record<string, jest.Mock>;
const goals = jest.requireMock("@/services/activity-goal-service") as Record<string, jest.Mock>;
const push = jest.requireMock("@/services/push-token-service") as Record<string, jest.Mock>;

const TWO_MONTH_TEXT = "dashboard.startAt2Months";
const DAY_MS = 24 * 60 * 60 * 1000;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(resolver => { resolve = resolver; });
  return { promise, resolve };
}

const dismissedValues: (boolean | null)[] = [];
let latestSleep: ReturnType<typeof useSleep> | null = null;

function Probe() {
  latestSleep = useSleep();
  if (mockSelectedBaby) dismissedValues.push(latestSleep.predictionBannerDismissed);
  return null;
}

function tree() {
  return (
    <SleepProvider>
      <Probe />
      <SleepPredictionCard babyName={mockSelectedBaby?.name} />
    </SleepProvider>
  );
}

async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  });
}

function babyAgedDays(id: string, days: number) {
  return {
    id,
    name: id,
    birthDate: new Date(Date.now() - days * DAY_MS).toISOString(),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function rememberBaby(baby: ReturnType<typeof babyAgedDays>) {
  const scope = BabyStorageService.scopeForUser("user-a", "household-a");
  await BabyStorageService.replaceAllBabies([baby], scope);
  await BabyStorageService.setSelectedBabyId(baby.id, scope);
}

describe("prediction card while the app starts", () => {
  let serverSleeps: ReturnType<typeof deferred<unknown[]>>;

  beforeEach(async () => {
    jest.clearAllMocks();
    dismissedValues.length = 0;
    latestSleep = null;
    mockForegroundLoaders.clear();
    mockSelectedBaby = null;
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
    push.fetchWakeWindowPreference.mockResolvedValue({ data: null });
    serverSleeps = deferred<unknown[]>();
    activitySync.fetchSleepFromDatabase.mockReturnValue(serverSleeps.promise);
    await AsyncStorage.clear();
  });

  it("never shows a hidden 2-month card, however slow the server is", async () => {
    mockSelectedBaby = babyAgedDays("baby-a", 30);
    await SleepStorageService.setPredictionBannerDismissed("baby-a", true);

    const view = render(tree());
    expect(screen.queryByText(TWO_MONTH_TEXT)).toBeNull();
    await settle();
    expect(screen.queryByText(TWO_MONTH_TEXT)).toBeNull();

    await act(async () => { serverSleeps.resolve([]); });
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("ready"));

    expect(screen.queryByText(TWO_MONTH_TEXT)).toBeNull();
    expect(dismissedValues).not.toContain(false);
    view.unmount();
  });

  it("shows the 2-month card before the server answers when it was not hidden", async () => {
    mockSelectedBaby = babyAgedDays("baby-a", 30);

    const view = render(tree());
    await settle();

    expect(screen.getByText(TWO_MONTH_TEXT)).toBeTruthy();
    await act(async () => { serverSleeps.resolve([]); });
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("ready"));
    expect(screen.getByText(TWO_MONTH_TEXT)).toBeTruthy();
    view.unmount();
  });

  it("still shows the 2-month card when the saved choice cannot be read", async () => {
    mockSelectedBaby = babyAgedDays("baby-a", 30);
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const read = jest
      .spyOn(SleepStorageService, "getPredictionBannerDismissed")
      .mockRejectedValue(new Error("storage unavailable"));

    const view = render(tree());
    await act(async () => { serverSleeps.resolve([]); });
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("ready"));

    expect(screen.getByText(TWO_MONTH_TEXT)).toBeTruthy();
    view.unmount();
    read.mockRestore();
    consoleError.mockRestore();
  });

  it("keeps the card hidden while a refresh waits for the server", async () => {
    mockSelectedBaby = babyAgedDays("baby-a", 30);
    await SleepStorageService.setPredictionBannerDismissed("baby-a", true);
    const view = render(tree());
    await act(async () => { serverSleeps.resolve([]); });
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("ready"));

    const refreshed = deferred<unknown[]>();
    activitySync.fetchSleepFromDatabase.mockReturnValue(refreshed.promise);
    let refresh!: Promise<void>;
    act(() => { refresh = mockForegroundLoaders.get("sleep_sessions")!(); });
    await settle();
    expect(screen.queryByText(TWO_MONTH_TEXT)).toBeNull();

    await act(async () => { refreshed.resolve([]); await refresh; });
    expect(dismissedValues).not.toContain(false);
    view.unmount();
  });

  it("uses each baby's own choice when switching", async () => {
    mockSelectedBaby = babyAgedDays("baby-a", 30);
    await SleepStorageService.setPredictionBannerDismissed("baby-a", true);
    activitySync.fetchSleepFromDatabase.mockResolvedValue([]);
    const view = render(tree());
    await waitFor(() => expect(latestSleep?.babyBinding.status).toBe("ready"));
    expect(screen.queryByText(TWO_MONTH_TEXT)).toBeNull();

    mockSelectedBaby = babyAgedDays("baby-b", 30);
    view.rerender(tree());
    await waitFor(() => expect(screen.getByText(TWO_MONTH_TEXT)).toBeTruthy());

    mockSelectedBaby = babyAgedDays("baby-a", 30);
    view.rerender(tree());
    await waitFor(() => expect(screen.queryByText(TWO_MONTH_TEXT)).toBeNull());
    view.unmount();
  });

  it("shows no placeholder before the baby loads when the card is hidden", async () => {
    await rememberBaby(babyAgedDays("baby-a", 30));
    await SleepStorageService.setPredictionBannerDismissed("baby-a", true);

    const view = render(tree());
    expect(view.toJSON()).toBeNull();
    await settle();
    expect(view.toJSON()).toBeNull();
    view.unmount();
  });

  it.each([
    ["the card was not hidden", 30, false],
    ["the baby is past 2 months", 90, true],
  ])("shows the placeholder before the baby loads when %s", async (_name, days, dismissed) => {
    await rememberBaby(babyAgedDays("baby-a", days));
    await SleepStorageService.setPredictionBannerDismissed("baby-a", dismissed);

    const view = render(tree());
    await settle();
    expect(view.toJSON()).not.toBeNull();
    view.unmount();
  });

  it("shows the placeholder on a phone with no saved baby yet", async () => {
    const view = render(tree());
    await settle();
    expect(view.toJSON()).not.toBeNull();
    view.unmount();
  });
});
