import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, render, waitFor } from "@testing-library/react-native";
import React from "react";
import { AppState, Platform } from "react-native";
import { FeedingProvider, useFeeding } from "@/contexts/feeding-context";
import { PumpingProvider, usePumping } from "@/contexts/pumping-context";
import { SleepProvider, useSleep } from "@/contexts/sleep-context";
import { TummyTimeProvider, useTummyTime } from "@/contexts/tummyTime-context";
import type { CreateFeedingInput } from "@/services/feeding-storage";
import { FeedingStorageService } from "@/services/feeding-storage";
import type { CreateSleepInput } from "@/services/sleep-storage";
import { SleepStorageService } from "@/services/sleep-storage";
import type { CreatePumpingInput } from "@/services/pumping-storage";
import { PumpingStorageService } from "@/services/pumping-storage";
import type { CreateTummyTimeInput } from "@/services/tummyTime-storage";
import { TummyTimeStorageService } from "@/services/tummyTime-storage";
import { setStorageUserId } from "@/services/storage-prefix";
import type { RemoteChange } from "@/services/sync";

// Two babies, every timer type. The user switches the selected baby while
// timers run; switching must never stop, move or delete any baby's timer.

type MockServerLock = {
  id: string;
  babyId: string;
  activityType: string;
  startedBy: string;
  startedByName: string;
  startedAt: string;
  timerData?: Record<string, unknown>;
};

const mockServerLocks = new Map<string, MockServerLock>();
let mockActiveTimerLocks: MockServerLock[] = [];
let mockUuidCounter = 0;
let mockLockCounter = 0;
const mockRemoteSubscribers = new Map<string, (change: RemoteChange) => void>();

const babyA = { id: "baby-a", name: "Older" };
const babyB = { id: "baby-b", name: "Newborn" };
let mockSelectedBaby: { id: string; name: string } | null = babyA;
let mockAuthUser: { id: string; householdId: string } | null = {
  id: "user-1",
  householdId: "household-1",
};

function mockDigestForSeed(value: string): string {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0").repeat(8);
}

jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  randomUUID: jest.fn(() =>
    `00000000-0000-4000-8000-${(++mockUuidCounter).toString().padStart(12, "0")}`
  ),
  digestStringAsync: jest.fn(async (_algorithm: string, value: string) =>
    mockDigestForSeed(value)
  ),
}));

jest.mock("@/services/extension-storage", () => ({
  loadExtensionStorage: jest.fn(async () => ({
    get: async () => null,
    set: async () => undefined,
    reloadWidget: jest.fn().mockResolvedValue(undefined),
  })),
}));

const mockRouter = { push: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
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
    subscribeToRemoteChanges: (
      table: string,
      callback: (change: RemoteChange) => void
    ) => {
      mockRemoteSubscribers.set(table, callback);
      return () => mockRemoteSubscribers.delete(table);
    },
    registerForegroundRefreshLoader: jest.fn(() => jest.fn()),
  }),
}));

// The real lock provider only holds the selected baby's locks, and on the
// first render after a switch it still holds the previous baby's locks.
// switchBaby() below reproduces that order.
const mockGetLockForActivity = (babyId: string, activityType: string) =>
  mockActiveTimerLocks.find(
    (lock) => lock.babyId === babyId && lock.activityType === activityType
  ) ?? null;
const mockRemoveLock = jest.fn();
const mockRefreshLocks = jest.fn().mockResolvedValue(undefined);

jest.mock("@/contexts/active-timers-context", () => ({
  useActiveTimers: () => ({
    locks: mockActiveTimerLocks,
    isLoading: false,
    getLockForActivity: mockGetLockForActivity,
    removeLock: mockRemoveLock,
    refreshLocks: mockRefreshLocks,
  }),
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
  fetchPumpingFromDatabase: jest.fn(),
  createPumpingInDatabase: jest.fn(),
  updatePumpingInDatabase: jest.fn(),
  deletePumpingFromDatabase: jest.fn(),
  fetchTummyTimeFromDatabase: jest.fn(),
  createTummyTimeInDatabase: jest.fn(),
  updateTummyTimeInDatabase: jest.fn(),
  deleteTummyTimeFromDatabase: jest.fn(),
}));

jest.mock("@/services/supabase", () => ({
  supabase: { from: jest.fn() },
}));

jest.mock("@/services/live-activity-push-token-service", () => ({
  refreshLiveActivityPushTokens: jest.fn(),
}));

// A small in-memory server: one lock per baby and timer type. Acquiring a
// lock that another timer holds fails, like the real server does.
jest.mock("@/services/active-timer-service", () => {
  const actual = jest.requireActual<
    typeof import("@/services/active-timer-service")
  >("@/services/active-timer-service");
  const key = (babyId: string, activityType: string) => `${babyId}:${activityType}`;
  const getActiveTimerLock = jest.fn(
    async (babyId: string, activityType: string) =>
      mockServerLocks.get(key(babyId, activityType)) ?? null
  );
  const acquireTimerLock = jest.fn(
    async (
      babyId: string,
      activityType: string,
      userId: string,
      timerData?: Record<string, unknown>,
      startedAt?: Date
    ) => {
      const existing = mockServerLocks.get(key(babyId, activityType));
      if (
        existing &&
        existing.timerData?.timerInstanceId !== timerData?.timerInstanceId
      ) {
        return {
          success: false,
          lockHolderId: existing.startedBy,
          lockHolderName: existing.startedByName,
          startedAt: existing.startedAt,
        };
      }
      mockServerLocks.set(key(babyId, activityType), {
        id: existing?.id ?? `lock-${++mockLockCounter}`,
        babyId,
        activityType,
        startedBy: userId,
        startedByName: "Caregiver",
        startedAt: (startedAt ?? new Date()).toISOString(),
        timerData,
      });
      return { success: true };
    }
  );
  const releaseTimerLock = jest.fn(
    async (
      babyId: string,
      activityType: string,
      _userId: string,
      timerInstanceId?: string
    ) => {
      const existing = mockServerLocks.get(key(babyId, activityType));
      if (!existing) return false;
      if (
        timerInstanceId &&
        existing.timerData?.timerInstanceId !== timerInstanceId
      ) {
        return false;
      }
      mockServerLocks.delete(key(babyId, activityType));
      return true;
    }
  );
  const queuePendingLockRelease = jest.fn(actual.queuePendingLockRelease);
  return {
    hasPendingLockRelease: actual.hasPendingLockRelease,
    acquireTimerLock,
    releaseTimerLock,
    releaseTimerLockDurably: jest.fn(
      async (
        babyId: string,
        activityType: string,
        userId: string,
        timerInstanceId?: string,
        startedAt?: string
      ) => {
        await queuePendingLockRelease(
          babyId,
          activityType,
          userId,
          timerInstanceId,
          startedAt
        );
        return releaseTimerLock(babyId, activityType, userId, timerInstanceId);
      }
    ),
    updateTimerData: jest.fn(
      async (
        babyId: string,
        activityType: string,
        _userId: string,
        timerData: Record<string, unknown>
      ) => {
        const existing = mockServerLocks.get(key(babyId, activityType));
        if (existing?.timerData?.timerInstanceId !== timerData.timerInstanceId) {
          return false;
        }
        existing.timerData = timerData;
        return true;
      }
    ),
    updateTimerStartTime: jest.fn().mockResolvedValue(true),
    queuePendingTimerStartEdit: jest.fn().mockResolvedValue(undefined),
    getActiveTimerLock,
    getActiveTimerSnapshotForBaby: jest.fn(async (babyId: string) =>
      [...mockServerLocks.values()].filter((lock) => lock.babyId === babyId)
    ),
    findActiveTimerLock: jest.fn(
      (snapshot: Array<{ activityType: string }>, activityType: string) =>
        snapshot.find((lock) => lock.activityType === activityType) ?? null
    ),
    queuePendingLockRelease,
  };
});

jest.mock("@/services/live-activity-service", () => ({
  startTimerLiveActivity: jest.fn(),
  endTimerLiveActivity: jest.fn(),
  endLiveActivityByType: jest.fn(),
  updateTimerLiveActivity: jest.fn(),
  isLiveActivityRunningWithTimeout: jest.fn(),
  pauseTimerLiveActivity: jest.fn(),
  resumeTimerLiveActivity: jest.fn(),
  syncTimerLiveActivityPause: jest.fn(),
  bindTimerLiveActivity: jest.fn(),
}));

jest.mock("@/services/push-token-service", () => ({
  fetchWakeWindowPreference: jest.fn(),
  upsertWakeWindowPreference: jest.fn(),
}));

jest.mock("@/services/activity-goal-service", () => ({
  fetchActivityGoal: jest.fn(),
  upsertActivityGoal: jest.fn(),
}));

let feedingState: ReturnType<typeof useFeeding> | null = null;
let sleepState: ReturnType<typeof useSleep> | null = null;
let pumpingState: ReturnType<typeof usePumping> | null = null;
let tummyTimeState: ReturnType<typeof useTummyTime> | null = null;
// Every render's selected baby and the timer start times the providers
// exposed in it, so a test can prove no single render (which widgets, alerts
// and the Watch read) paired one baby with another baby's timer.
let renderLog: Array<{
  babyId: string;
  starts: Array<string | null>;
  entryBabyIds: string[];
  hasPredictionModel: boolean;
  dayStartHour: number | null;
}> = [];

function ProviderHarness() {
  feedingState = useFeeding();
  sleepState = useSleep();
  pumpingState = usePumping();
  tummyTimeState = useTummyTime();
  renderLog.push({
    babyId: mockSelectedBaby?.id ?? "none",
    starts: [feedingState, sleepState, pumpingState, tummyTimeState].map(
      (provider) => provider.activeTimer?.startTime?.toISOString() ?? null
    ),
    entryBabyIds: [
      ...feedingState.feedings,
      ...sleepState.sleeps,
      ...pumpingState.pumpings,
      ...tummyTimeState.tummyTimes,
    ].map((entry) => entry.babyId),
    hasPredictionModel: sleepState.sleepPredictionModel !== null,
    dayStartHour: sleepState.wakeWindowConfig?.dayStartHour ?? null,
  });
  return null;
}

function RealTimerProviders() {
  return (
    <FeedingProvider>
      <SleepProvider>
        <PumpingProvider>
          <TummyTimeProvider>
            <ProviderHarness />
          </TummyTimeProvider>
        </PumpingProvider>
      </SleepProvider>
    </FeedingProvider>
  );
}

const storages = {
  feeding: FeedingStorageService,
  sleep: SleepStorageService,
  pumping: PumpingStorageService,
  tummyTime: TummyTimeStorageService,
};

type TimerKind = keyof typeof storages;
const timerKinds: TimerKind[] = ["feeding", "sleep", "pumping", "tummyTime"];

function shownTimers() {
  return {
    feeding: feedingState?.activeTimer ?? null,
    sleep: sleepState?.activeTimer ?? null,
    pumping: pumpingState?.activeTimer ?? null,
    tummyTime: tummyTimeState?.activeTimer ?? null,
  };
}

function shownStartTimes() {
  const timers = shownTimers();
  return Object.fromEntries(
    timerKinds.map((kind) => [kind, timers[kind]?.startTime?.toISOString() ?? null])
  );
}

function allStartedAt(iso: string | null) {
  return Object.fromEntries(timerKinds.map((kind) => [kind, iso]));
}

async function storedStartTimes(babyId: string) {
  const entries = await Promise.all(
    timerKinds.map(async (kind) => {
      const timer = await storages[kind].getActiveTimer(babyId);
      return [kind, timer ? new Date(timer.startedAt).toISOString() : null] as const;
    })
  );
  return Object.fromEntries(entries);
}

async function savedEntryStarts(babyId: string) {
  const [feedings, sleeps, pumpings, tummyTimes] = await Promise.all([
    FeedingStorageService.getAllFeedings(babyId),
    SleepStorageService.getAllSleeps(babyId),
    PumpingStorageService.getAllPumpings(babyId),
    TummyTimeStorageService.getAllTummyTimes(babyId),
  ]);
  const starts = (entries: Array<{ startedAt: string }>) =>
    entries.map((entry) => new Date(entry.startedAt).toISOString());
  return {
    feeding: starts(feedings),
    sleep: starts(sleeps),
    pumping: starts(pumpings),
    tummyTime: starts(tummyTimes),
  };
}

function serverLockBabies() {
  return [...mockServerLocks.values()]
    .map((lock) => `${lock.babyId}:${lock.activityType}`)
    .sort();
}

function locksFor(babyId: string) {
  return [...mockServerLocks.values()].filter((lock) => lock.babyId === babyId);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function waitForLoaded() {
  await waitFor(() =>
    expect([
      feedingState?.isLoading,
      sleepState?.isLoading,
      pumpingState?.isLoading,
      tummyTimeState?.isLoading,
    ]).toEqual([false, false, false, false])
  );
  await settle();
}

type View = ReturnType<typeof render>;

// Mirrors the real order of events on a switch: the providers see the new
// baby first, while the lock provider still holds the old baby's locks; then
// the lock provider loads the new baby's locks.
async function switchBaby(view: View, baby: { id: string; name: string }) {
  mockSelectedBaby = baby;
  view.rerender(<RealTimerProviders />);
  await act(async () => undefined);
  mockActiveTimerLocks = mockAuthUser ? locksFor(baby.id) : [];
  view.rerender(<RealTimerProviders />);
  await waitForLoaded();
}

// After a local start the realtime update brings the new locks in.
async function publishLocks(view: View) {
  mockActiveTimerLocks =
    mockAuthUser && mockSelectedBaby ? locksFor(mockSelectedBaby.id) : [];
  view.rerender(<RealTimerProviders />);
  await settle();
}

async function startAll(start: Date) {
  await act(async () => {
    await feedingState!.startBreastfeeding("left", start);
    await sleepState!.startSleep("nap", start);
    await pumpingState!.startPumping("both", start);
    await tummyTimeState!.startTummyTime(start);
  });
}

async function stopAll() {
  await act(async () => {
    await feedingState!.stopBreastfeeding();
    await sleepState!.stopSleep();
    await pumpingState!.stopPumping(0);
    await tummyTimeState!.stopTummyTime();
  });
  await settle();
}

// Saves one finished entry of every kind for the first baby and a cached sleep
// prediction, then switches to the second baby, which has neither.
async function expectNoFirstBabyDataAfterSwitch() {
  await SleepStorageService.setSleepPredictionModel(babyA.id, { version: 1, babyId: babyA.id });
  const view = render(<RealTimerProviders />);
  await waitForLoaded();
  await startAll(new Date(Date.now() - 20 * 60 * 1000));
  await stopAll();
  await waitFor(() => expect(sleepState?.sleepPredictionModel).not.toBeNull());
  expect(renderLog.at(-1)?.entryBabyIds).toContain(babyA.id);

  renderLog = [];
  await switchBaby(view, babyB);

  const secondBabyRenders = renderLog.filter((entry) => entry.babyId === babyB.id);
  expect(secondBabyRenders.length).toBeGreaterThan(0);
  for (const entry of secondBabyRenders) {
    expect(entry.entryBabyIds).not.toContain(babyA.id);
    expect(entry.hasPredictionModel).toBe(false);
  }
  return view;
}

describe("switching babies while timers run", () => {
  const originalPlatformOS = Platform.OS;
  let aStart: Date;
  let bStart: Date;

  beforeAll(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  });

  afterAll(() => {
    Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    mockUuidCounter = 0;
    mockLockCounter = 0;
    feedingState = null;
    sleepState = null;
    pumpingState = null;
    tummyTimeState = null;
    renderLog = [];
    mockSelectedBaby = babyA;
    mockAuthUser = { id: "user-1", householdId: "household-1" };
    mockServerLocks.clear();
    mockActiveTimerLocks = [];
    mockRemoteSubscribers.clear();
    await AsyncStorage.clear();
    setStorageUserId("user-1");
    aStart = new Date(Date.now() - 20 * 60_000);
    bStart = new Date(Date.now() - 10 * 60_000);

    jest.spyOn(AppState, "addEventListener").mockImplementation(() => ({
      remove: jest.fn(),
    }));

    const activitySync = jest.requireMock("@/services/activity-sync-service") as Record<string, jest.Mock>;
    activitySync.fetchFeedingsFromDatabase.mockImplementation(
      (babyId: string) => FeedingStorageService.getAllFeedings(babyId)
    );
    activitySync.fetchSleepFromDatabase.mockImplementation(
      (babyId: string) => SleepStorageService.getAllSleeps(babyId)
    );
    activitySync.fetchPumpingFromDatabase.mockImplementation(
      (babyId: string) => PumpingStorageService.getAllPumpings(babyId)
    );
    activitySync.fetchTummyTimeFromDatabase.mockImplementation(
      (babyId: string) => TummyTimeStorageService.getAllTummyTimes(babyId)
    );
    activitySync.createFeedingInDatabase.mockImplementation(
      async (input: CreateFeedingInput) => FeedingStorageService.addFeeding(input)
    );
    activitySync.createSleepInDatabase.mockImplementation(
      async (input: CreateSleepInput) => SleepStorageService.addSleep(input)
    );
    activitySync.createPumpingInDatabase.mockImplementation(
      async (input: CreatePumpingInput) => PumpingStorageService.addPumping(input)
    );
    activitySync.createTummyTimeInDatabase.mockImplementation(
      async (input: CreateTummyTimeInput) => TummyTimeStorageService.addTummyTime(input)
    );

    const liveActivities = jest.requireMock("@/services/live-activity-service") as Record<string, jest.Mock>;
    let liveActivityCounter = 0;
    liveActivities.startTimerLiveActivity.mockImplementation(
      async () => `live-activity-${++liveActivityCounter}`
    );
    liveActivities.endTimerLiveActivity.mockResolvedValue(true);
    liveActivities.endLiveActivityByType.mockResolvedValue(true);
    liveActivities.isLiveActivityRunningWithTimeout.mockResolvedValue(true);

    const goals = jest.requireMock("@/services/activity-goal-service") as Record<string, jest.Mock>;
    goals.fetchActivityGoal.mockResolvedValue(null);
    const pushTokens = jest.requireMock("@/services/push-token-service") as Record<string, jest.Mock>;
    pushTokens.fetchWakeWindowPreference.mockResolvedValue(null);
  });

  describe("one baby", () => {
    it("keeps every running timer when the same baby is refreshed or briefly missing", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);
      const liveActivities = jest.requireMock("@/services/live-activity-service") as Record<string, jest.Mock>;
      liveActivities.endTimerLiveActivity.mockClear();
      liveActivities.endLiveActivityByType.mockClear();
      renderLog = [];

      // A refreshed baby record: same id, new object.
      mockSelectedBaby = { ...babyA };
      view.rerender(<RealTimerProviders />);
      await waitForLoaded();
      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));

      // The baby briefly missing while the baby list reloads, then back.
      mockSelectedBaby = null;
      view.rerender(<RealTimerProviders />);
      await waitForLoaded();
      mockSelectedBaby = babyA;
      view.rerender(<RealTimerProviders />);
      await waitForLoaded();
      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));

      for (const entry of renderLog.filter((logged) => logged.babyId === babyA.id)) {
        expect(entry.starts).toEqual([
          aStart.toISOString(),
          aStart.toISOString(),
          aStart.toISOString(),
          aStart.toISOString(),
        ]);
      }
      await expect(storedStartTimes(babyA.id)).resolves.toEqual(
        allStartedAt(aStart.toISOString())
      );
      expect(serverLockBabies()).toHaveLength(4);
      expect(liveActivities.endTimerLiveActivity).not.toHaveBeenCalled();
      expect(liveActivities.endLiveActivityByType).not.toHaveBeenCalled();

      await stopAll();
      await expect(savedEntryStarts(babyA.id)).resolves.toEqual({
        feeding: [aStart.toISOString()],
        sleep: [aStart.toISOString()],
        pumping: [aStart.toISOString()],
        tummyTime: [aStart.toISOString()],
      });
    });
  });

  describe("signed in", () => {
    it("switching to a baby without timers shows none and leaves the first baby's timers alone", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);
      const liveActivities = jest.requireMock("@/services/live-activity-service") as Record<string, jest.Mock>;
      liveActivities.endTimerLiveActivity.mockClear();
      liveActivities.endLiveActivityByType.mockClear();

      await switchBaby(view, babyB);

      expect(shownTimers()).toEqual({
        feeding: null,
        sleep: null,
        pumping: null,
        tummyTime: null,
      });
      await expect(storedStartTimes(babyA.id)).resolves.toEqual(
        allStartedAt(aStart.toISOString())
      );
      expect(serverLockBabies()).toEqual([
        "baby-a:feeding",
        "baby-a:pumping",
        "baby-a:sleep",
        "baby-a:tummy_time",
      ]);
      // Switching away keeps the first baby's Lock Screen timers too.
      expect(liveActivities.endTimerLiveActivity).not.toHaveBeenCalled();
      expect(liveActivities.endLiveActivityByType).not.toHaveBeenCalled();

      await switchBaby(view, babyA);

      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));
      for (const timer of Object.values(shownTimers())) {
        expect(timer?.isRunning).toBe(true);
      }
    });

    it("keeps both babies' timers through A to B to A and saves each stop under its own baby", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);

      await switchBaby(view, babyB);
      await startAll(bStart);
      await publishLocks(view);
      expect(shownStartTimes()).toEqual(allStartedAt(bStart.toISOString()));

      await switchBaby(view, babyA);

      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));
      await expect(storedStartTimes(babyA.id)).resolves.toEqual(
        allStartedAt(aStart.toISOString())
      );
      await expect(storedStartTimes(babyB.id)).resolves.toEqual(
        allStartedAt(bStart.toISOString())
      );
      expect(serverLockBabies()).toHaveLength(8);

      await switchBaby(view, babyB);
      expect(shownStartTimes()).toEqual(allStartedAt(bStart.toISOString()));

      await stopAll();
      await expect(savedEntryStarts(babyB.id)).resolves.toEqual({
        feeding: [bStart.toISOString()],
        sleep: [bStart.toISOString()],
        pumping: [bStart.toISOString()],
        tummyTime: [bStart.toISOString()],
      });
      await expect(storedStartTimes(babyA.id)).resolves.toEqual(
        allStartedAt(aStart.toISOString())
      );

      await switchBaby(view, babyA);
      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));

      await act(async () => {
        await feedingState!.pauseBreastfeeding();
        await sleepState!.pauseSleep();
        await pumpingState!.pausePumping();
        await tummyTimeState!.pauseTummyTime();
      });
      for (const timer of Object.values(shownTimers())) {
        expect(timer?.isPaused).toBe(true);
      }
      await act(async () => {
        await feedingState!.resumeBreastfeeding();
        await sleepState!.resumeSleep();
        await pumpingState!.resumePumping();
        await tummyTimeState!.resumeTummyTime();
      });
      for (const timer of Object.values(shownTimers())) {
        expect(timer?.isPaused).toBe(false);
      }
      // Pausing A never touched B's stored timers.
      for (const kind of timerKinds) {
        await expect(storages[kind].getActiveTimer(babyB.id)).resolves.toBeNull();
      }
      await stopAll();

      await expect(savedEntryStarts(babyA.id)).resolves.toEqual({
        feeding: [aStart.toISOString()],
        sleep: [aStart.toISOString()],
        pumping: [aStart.toISOString()],
        tummyTime: [aStart.toISOString()],
      });
      await expect(savedEntryStarts(babyB.id)).resolves.toEqual({
        feeding: [bStart.toISOString()],
        sleep: [bStart.toISOString()],
        pumping: [bStart.toISOString()],
        tummyTime: [bStart.toISOString()],
      });
      expect(serverLockBabies()).toEqual([]);
    });

    it("starts a new timer on the first baby after switching away and back", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);
      await switchBaby(view, babyB);
      await switchBaby(view, babyA);
      await stopAll();

      const restart = new Date(Date.now() - 60_000);
      let results: Array<{ success: boolean }> = [];
      await act(async () => {
        results = [
          await feedingState!.startBreastfeeding("left", restart),
          await sleepState!.startSleep("nap", restart),
          await pumpingState!.startPumping("both", restart),
          await tummyTimeState!.startTummyTime(restart),
        ];
      });

      expect(results.map((result) => result.success)).toEqual([true, true, true, true]);
      expect(shownStartTimes()).toEqual(allStartedAt(restart.toISOString()));
    });

    it("brings back both babies' timers after the app reopens", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);
      await switchBaby(view, babyB);
      await startAll(bStart);
      await publishLocks(view);
      view.unmount();

      mockSelectedBaby = babyA;
      mockActiveTimerLocks = locksFor(babyA.id);
      const reopened = render(<RealTimerProviders />);
      await waitForLoaded();
      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));

      await switchBaby(reopened, babyB);
      expect(shownStartTimes()).toEqual(allStartedAt(bStart.toISOString()));
    });

    it("drops the first baby's timers when another phone stopped them while the second baby was shown", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);
      await switchBaby(view, babyB);

      // Another household member stops all of A's timers.
      for (const lock of locksFor(babyA.id)) {
        mockServerLocks.delete(`${lock.babyId}:${lock.activityType}`);
      }

      await switchBaby(view, babyA);

      expect(shownTimers()).toEqual({
        feeding: null,
        sleep: null,
        pumping: null,
        tummyTime: null,
      });
      await expect(storedStartTimes(babyA.id)).resolves.toEqual(allStartedAt(null));
    });

    it("never shows the first baby's entries or sleep prediction in any render after a switch", async () => {
      const view = await expectNoFirstBabyDataAfterSwitch();

      await switchBaby(view, babyA);
      expect(renderLog.at(-1)?.entryBabyIds).toContain(babyA.id);
      expect(renderLog.at(-1)?.entryBabyIds).not.toContain(babyB.id);
      await waitFor(() => expect(sleepState?.sleepPredictionModel).not.toBeNull());
    });

    it("never builds the second baby's prediction with the first baby's sleep settings", async () => {
      const settings = { enabled: true, napCount: 2, slots: [], source: "custom" as const, dayEndHour: 19 };
      await SleepStorageService.setWakeWindowConfig(babyA.id, { ...settings, dayStartHour: 5 });
      await SleepStorageService.setWakeWindowConfig(babyB.id, { ...settings, dayStartHour: 8 });
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await waitFor(() => expect(sleepState?.wakeWindowConfig?.dayStartHour).toBe(5));

      renderLog = [];
      await switchBaby(view, babyB);
      await waitFor(() => expect(sleepState?.wakeWindowConfig?.dayStartHour).toBe(8));

      const secondBabyRenders = renderLog.filter((entry) => entry.babyId === babyB.id);
      expect(secondBabyRenders.length).toBeGreaterThan(0);
      for (const entry of secondBabyRenders) {
        expect(entry.dayStartHour).not.toBe(5);
      }
    });

    it("never exposes the first baby's timers in any render after switching to the second baby", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);
      renderLog = [];

      await switchBaby(view, babyB);

      const secondBabyRenders = renderLog.filter((entry) => entry.babyId === babyB.id);
      expect(secondBabyRenders.length).toBeGreaterThan(0);
      for (const entry of secondBabyRenders) {
        expect(entry.starts).toEqual([null, null, null, null]);
      }
    });
  });

  // A start, stop or restore that is still waiting on the network when the
  // user switches babies must finish for its own baby and never change what
  // the newly selected baby's screen shows.
  describe("switching while timer work is still in flight", () => {
    const kinds = [
      {
        kind: "feeding" as const,
        create: "createFeedingInDatabase",
        start: (at: Date) => feedingState!.startBreastfeeding("left", at),
        stop: () => feedingState!.stopBreastfeeding(),
        records: () => feedingState?.feedings ?? [],
      },
      {
        kind: "sleep" as const,
        create: "createSleepInDatabase",
        start: (at: Date) => sleepState!.startSleep("nap", at),
        stop: () => sleepState!.stopSleep(),
        records: () => sleepState?.sleeps ?? [],
      },
      {
        kind: "pumping" as const,
        create: "createPumpingInDatabase",
        start: (at: Date) => pumpingState!.startPumping("both", at),
        stop: () => pumpingState!.stopPumping(0),
        records: () => pumpingState?.pumpings ?? [],
      },
      {
        kind: "tummyTime" as const,
        create: "createTummyTimeInDatabase",
        start: (at: Date) => tummyTimeState!.startTummyTime(at),
        stop: () => tummyTimeState!.stopTummyTime(),
        records: () => tummyTimeState?.tummyTimes ?? [],
      },
    ];

    it.each(kinds)(
      "$kind: a stop still saving when the user switches shows the new baby's own timer and saves under the first baby",
      async ({ kind, create, stop, records }) => {
        const view = render(<RealTimerProviders />);
        await waitForLoaded();
        await startAll(aStart);
        await publishLocks(view);
        await switchBaby(view, babyB);
        await startAll(bStart);
        await publishLocks(view);
        await switchBaby(view, babyA);
        const liveActivities = jest.requireMock("@/services/live-activity-service") as Record<string, jest.Mock>;
        const bLiveActivityId = (await storages[kind].getActiveTimer(babyB.id))?.liveActivityId;
        expect(bLiveActivityId).toBeTruthy();

        const activitySync = jest.requireMock("@/services/activity-sync-service") as Record<string, jest.Mock>;
        const save = activitySync[create].getMockImplementation()!;
        const saveGate = deferred<void>();
        activitySync[create].mockImplementationOnce(async (...args: unknown[]) => {
          await saveGate.promise;
          return save(...args);
        });

        let stopping!: Promise<unknown>;
        await act(async () => {
          stopping = stop();
        });
        await switchBaby(view, babyB);
        await act(async () => {
          saveGate.resolve();
          await stopping;
        });
        await settle();

        expect(shownStartTimes()[kind]).toBe(bStart.toISOString());
        expect(records().map((entry) => entry.babyId)).not.toContain(babyA.id);
        await expect(storages[kind].getActiveTimer(babyB.id)).resolves.toMatchObject({
          startedAt: bStart.toISOString(),
        });
        expect(liveActivities.endTimerLiveActivity).not.toHaveBeenCalledWith(bLiveActivityId);
        const saved = await savedEntryStarts(babyA.id);
        expect(saved[kind]).toEqual([aStart.toISOString()]);
        await expect(storages[kind].getActiveTimer(babyA.id)).resolves.toBeNull();
      }
    );

    it.each(kinds)(
      "$kind: a start still waiting for its lock when the user switches never shows on the second baby",
      async ({ kind, start }) => {
        const view = render(<RealTimerProviders />);
        await waitForLoaded();
        const activeTimers = jest.requireMock("@/services/active-timer-service") as Record<string, jest.Mock>;
        const acquire = activeTimers.acquireTimerLock.getMockImplementation()!;
        const lockGate = deferred<void>();
        activeTimers.acquireTimerLock.mockImplementationOnce(async (...args: unknown[]) => {
          await lockGate.promise;
          return acquire(...args);
        });

        let starting!: Promise<unknown>;
        await act(async () => {
          starting = start(aStart);
        });
        await switchBaby(view, babyB);
        await act(async () => {
          lockGate.resolve();
          await starting;
        });
        await settle();

        expect(shownStartTimes()[kind]).toBeNull();
        await expect(storages[kind].getActiveTimer(babyB.id)).resolves.toBeNull();
        await expect(storages[kind].getActiveTimer(babyA.id)).resolves.toMatchObject({
          startedAt: aStart.toISOString(),
        });

        await switchBaby(view, babyA);
        expect(shownStartTimes()[kind]).toBe(aStart.toISOString());
      }
    );

    it("a restore for the baby the user just left never shows on the baby now selected", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await publishLocks(view);
      await switchBaby(view, babyB);
      await startAll(bStart);
      await publishLocks(view);
      await switchBaby(view, babyA);

      // B's restore waits on the lock refresh; A's restore does not.
      const refreshGate = deferred<void>();
      mockRefreshLocks.mockImplementationOnce(() => refreshGate.promise);
      mockSelectedBaby = babyB;
      view.rerender(<RealTimerProviders />);
      await act(async () => undefined);
      mockActiveTimerLocks = locksFor(babyB.id);
      view.rerender(<RealTimerProviders />);
      await settle();

      await switchBaby(view, babyA);
      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));

      await act(async () => {
        refreshGate.resolve();
      });
      await settle();

      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));
      await expect(storedStartTimes(babyA.id)).resolves.toEqual(
        allStartedAt(aStart.toISOString())
      );
      await expect(storedStartTimes(babyB.id)).resolves.toEqual(
        allStartedAt(bStart.toISOString())
      );
    });
  });

  describe("guest (no account)", () => {
    beforeEach(() => {
      mockAuthUser = null;
      setStorageUserId(null);
    });

    it("never shows the first baby's entries or sleep prediction in any render after a switch", async () => {
      await expectNoFirstBabyDataAfterSwitch();
    });

    it("never shows the first baby's timers on the second baby, and a stop there saves nothing", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);

      await switchBaby(view, babyB);

      expect(shownTimers()).toEqual({
        feeding: null,
        sleep: null,
        pumping: null,
        tummyTime: null,
      });
      await stopAll();
      await expect(savedEntryStarts(babyB.id)).resolves.toEqual({
        feeding: [],
        sleep: [],
        pumping: [],
        tummyTime: [],
      });
      await expect(storedStartTimes(babyA.id)).resolves.toEqual(
        allStartedAt(aStart.toISOString())
      );
    });

    it("keeps both babies' timers through A to B to A and saves each stop under its own baby", async () => {
      const view = render(<RealTimerProviders />);
      await waitForLoaded();
      await startAll(aStart);
      await switchBaby(view, babyB);
      await startAll(bStart);

      await switchBaby(view, babyA);
      expect(shownStartTimes()).toEqual(allStartedAt(aStart.toISOString()));
      await stopAll();

      await switchBaby(view, babyB);
      expect(shownStartTimes()).toEqual(allStartedAt(bStart.toISOString()));
      await stopAll();

      await expect(savedEntryStarts(babyA.id)).resolves.toEqual({
        feeding: [aStart.toISOString()],
        sleep: [aStart.toISOString()],
        pumping: [aStart.toISOString()],
        tummyTime: [aStart.toISOString()],
      });
      await expect(savedEntryStarts(babyB.id)).resolves.toEqual({
        feeding: [bStart.toISOString()],
        sleep: [bStart.toISOString()],
        pumping: [bStart.toISOString()],
        tummyTime: [bStart.toISOString()],
      });
    });
  });
});
