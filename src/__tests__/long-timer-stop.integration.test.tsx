import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, render, waitFor } from "@testing-library/react-native";
import React from "react";
import { Alert, AppState, Platform } from "react-native";
import { FeedingProvider, useFeeding } from "@/contexts/feeding-context";
import { PumpingProvider, usePumping } from "@/contexts/pumping-context";
import { SleepProvider, useSleep } from "@/contexts/sleep-context";
import { TummyTimeProvider, useTummyTime } from "@/contexts/tummyTime-context";
import { FeedingStorageService } from "@/services/feeding-storage";
import { PumpingStorageService } from "@/services/pumping-storage";
import { SleepStorageService } from "@/services/sleep-storage";
import { TummyTimeStorageService } from "@/services/tummyTime-storage";
import { EXTERNAL_TIMER_COMMAND_QUEUE_KEY } from "@/services/external-timer-command-service";
import { setStorageUserId } from "@/services/storage-prefix";
import {
  answerLongTimerQuestion,
  getCurrentLongTimerQuestion,
  isStoppedLongTimer,
  leaveLongTimerQuestion,
  type LongTimerAnswer,
} from "@/services/long-timer-questions";
import { useWidgetStopHandler } from "@/hooks/useWidgetStopHandler";

const mockExtensionStorageData = new Map<string, string>();
const mockRouter = { push: jest.fn() };
let mockUser: { id: string; householdId: string } | null = null;
let mockSelectedBaby = { id: "baby-1", name: "Baby One" };
let mockLocks: Array<Record<string, unknown>> = [];
const mockRefreshLocks = jest.fn().mockResolvedValue(undefined);
const mockRemoveLock = jest.fn();
const mockGetLock = (babyId: string, activityType: string) =>
  mockLocks.find(
    lock => lock.babyId === babyId && lock.activityType === activityType
  ) ?? null;

jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  randomUUID: jest.fn(() => "00000000-0000-4000-8000-000000000001"),
  digestStringAsync: jest.fn(async (_algorithm: string, value: string) => {
    let hash = 2166136261;
    for (const character of value) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0").repeat(8);
  }),
}));
jest.mock("@/services/extension-storage", () => ({
  loadExtensionStorage: jest.fn(async () => ({
    get: async (key: string) => mockExtensionStorageData.get(key) ?? null,
    set: async (key: string, value: string) => {
      mockExtensionStorageData.set(key, value);
    },
    reloadWidget: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("@/contexts/baby-context", () => ({
  useBaby: () => ({ selectedBaby: mockSelectedBaby }),
}));
jest.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: mockUser }),
}));
jest.mock("@/contexts/sync-context", () => ({
  useSync: () => ({
    subscribeToRemoteChanges: () => jest.fn(),
    registerForegroundRefreshLoader: jest.fn(() => jest.fn()),
  }),
}));
jest.mock("@/contexts/active-timers-context", () => ({
  useActiveTimers: () => ({
    locks: mockLocks,
    isLoading: false,
    getLockForActivity: mockGetLock,
    removeLock: mockRemoveLock,
    refreshLocks: mockRefreshLocks,
  }),
}));
jest.mock("@/services/sync", () => ({
  tombstonedId: jest.fn(() => null),
  upsertById: <T extends { id: string }>(items: T[], incoming: T) =>
    items.some(item => item.id === incoming.id)
      ? items.map(item => (item.id === incoming.id ? incoming : item))
      : [...items, incoming],
}));
jest.mock("@/services/activity-sync-service", () => ({
  fetchFeedingsFromDatabase: jest.fn(async () => []),
  createFeedingInDatabase: jest.fn(),
  fetchSleepFromDatabase: jest.fn(async () => []),
  createSleepInDatabase: jest.fn(),
  fetchPumpingFromDatabase: jest.fn(async () => []),
  createPumpingInDatabase: jest.fn(),
  fetchTummyTimeFromDatabase: jest.fn(async () => []),
  createTummyTimeInDatabase: jest.fn(),
}));
jest.mock("@/services/supabase", () => ({ supabase: { from: jest.fn() } }));
jest.mock("@/services/live-activity-push-token-service", () => ({
  refreshLiveActivityPushTokens: jest.fn(),
}));
jest.mock("@/services/active-timer-service", () => ({
  hasPendingLockRelease: jest.fn(async () => false),
  acquireTimerLock: jest.fn(async () => ({ success: true })),
  releaseTimerLock: jest.fn(async () => true),
  releaseTimerLockDurably: jest.fn(async () => true),
  updateTimerData: jest.fn(async () => true),
  updateTimerStartTime: jest.fn(async () => true),
  queuePendingTimerStartEdit: jest.fn(),
  queuePendingLockRelease: jest.fn(),
  isRetryableTimerWriteError: jest.fn(() => true),
  getActiveTimerLock: jest.fn(async (babyId: string, type: string) =>
    mockGetLock(babyId, type)
  ),
  getActiveTimerSnapshotForBaby: jest.fn(async () => mockLocks),
  findActiveTimerLock: (
    snapshot: Array<{ activityType: string }>,
    activityType: string
  ) => snapshot.find(lock => lock.activityType === activityType) ?? null,
}));
jest.mock("@/services/live-activity-service", () => ({
  startTimerLiveActivity: jest.fn(async () => null),
  endTimerLiveActivity: jest.fn(async () => true),
  endLiveActivityByType: jest.fn(async () => true),
  updateTimerLiveActivity: jest.fn(),
  isLiveActivityRunningWithTimeout: jest.fn(async () => false),
  bindTimerLiveActivity: jest.fn(),
  pauseTimerLiveActivity: jest.fn(),
  resumeTimerLiveActivity: jest.fn(),
  syncTimerLiveActivityPause: jest.fn(),
}));
jest.mock("@/services/push-token-service", () => ({
  fetchWakeWindowPreference: jest.fn(async () => null),
  upsertWakeWindowPreference: jest.fn(),
}));
jest.mock("@/services/activity-goal-service", () => ({
  fetchActivityGoal: jest.fn(async () => null),
  upsertActivityGoal: jest.fn(),
}));

const HOUR = 60 * 60 * 1000;
const TIMER = { timerInstanceId: "timer-1", activityId: "ignored" };
type Kind = "sleep" | "feeding" | "pumping" | "tummy_time";
const KINDS: Kind[] = ["sleep", "feeding", "pumping", "tummy_time"];

let sleep: ReturnType<typeof useSleep>;
let feeding: ReturnType<typeof useFeeding>;
let pumping: ReturnType<typeof usePumping>;
let tummyTime: ReturnType<typeof useTummyTime>;

function Harness() {
  sleep = useSleep();
  feeding = useFeeding();
  pumping = usePumping();
  tummyTime = useTummyTime();
  useWidgetStopHandler();
  return null;
}

function App() {
  return (
    <FeedingProvider>
      <SleepProvider>
        <PumpingProvider>
          <TummyTimeProvider>
            <Harness />
          </TummyTimeProvider>
        </PumpingProvider>
      </SleepProvider>
    </FeedingProvider>
  );
}

const activeTimer = (kind: Kind) =>
  ({
    sleep: () => sleep?.activeTimer,
    feeding: () => feeding?.activeTimer,
    pumping: () => pumping?.activeTimer,
    tummy_time: () => tummyTime?.activeTimer,
  })[kind]();

const stop = (kind: Kind): Promise<unknown> =>
  ({
    sleep: () => sleep.stopSleep(),
    feeding: () => feeding.stopBreastfeeding(),
    pumping: () => pumping.stopPumping(80),
    tummy_time: () => tummyTime.stopTummyTime(),
  })[kind]();

const stopRemote = (kind: Kind): Promise<unknown> =>
  ({
    sleep: () => sleep.stopRemoteSleep(),
    feeding: () => feeding.stopRemoteBreastfeeding(),
    pumping: () => pumping.stopRemotePumping(),
    tummy_time: () => tummyTime.stopRemoteTummyTime(),
  })[kind]();

const entries = async (kind: Kind) =>
  ({
    sleep: () => SleepStorageService.getAllSleeps("baby-1"),
    feeding: () => FeedingStorageService.getAllFeedings("baby-1"),
    pumping: () => PumpingStorageService.getAllPumpings("baby-1"),
    tummy_time: () => TummyTimeStorageService.getAllTummyTimes("baby-1"),
  })[kind]();

async function storeTimer(
  kind: Kind,
  startedAt: Date,
  extra: Record<string, unknown> = {}
) {
  const data = {
    ...TIMER,
    startedAt: startedAt.toISOString(),
    lockState: mockUser ? "owned" : "accountless",
    type: kind === "sleep" ? "nap" : "breast",
    side: "left",
    leftAccumulatedSeconds: 0,
    rightAccumulatedSeconds: 0,
    currentSideStartedAt: startedAt.toISOString(),
    morningClassification: "automatic",
    ...extra,
  } as never;
  if (kind === "sleep") await SleepStorageService.setActiveTimer("baby-1", data);
  if (kind === "feeding") await FeedingStorageService.setActiveTimer("baby-1", data);
  if (kind === "pumping") await PumpingStorageService.setActiveTimer("baby-1", data);
  if (kind === "tummy_time") await TummyTimeStorageService.setActiveTimer("baby-1", data);
}

function queueExternalStop(kind: Kind, eventAt: Date, volumeMl?: number) {
  mockExtensionStorageData.set(
    EXTERNAL_TIMER_COMMAND_QUEUE_KEY,
    JSON.stringify({
      version: 1,
      commands: [
        {
          id: "command-1",
          action: "stop",
          activityType: kind,
          babyId: "baby-1",
          timerInstanceId: TIMER.timerInstanceId,
          eventAt: eventAt.toISOString(),
          source: "widget",
          ...(volumeMl === undefined ? {} : { payload: { volumeMl } }),
        },
      ],
    })
  );
}

const queuedCommands = () =>
  JSON.parse(
    mockExtensionStorageData.get(EXTERNAL_TIMER_COMMAND_QUEUE_KEY) ??
      JSON.stringify({ commands: [] })
  ).commands as unknown[];

const answer = (value: LongTimerAnswer) =>
  act(async () => {
    await answerLongTimerQuestion(TIMER.timerInstanceId, value);
    await new Promise(resolve => setTimeout(resolve, 50));
  });

const storedTimer = async (kind: Kind) =>
  ({
    sleep: () => SleepStorageService.getActiveTimer("baby-1"),
    feeding: () => FeedingStorageService.getActiveTimer("baby-1"),
    pumping: () => PumpingStorageService.getActiveTimer("baby-1"),
    tummy_time: () => TummyTimeStorageService.getActiveTimer("baby-1"),
  })[kind]();

function signIn() {
  mockUser = { id: "user-1", householdId: "household-1" };
  setStorageUserId("user-1");
}

function lockFor(kind: Kind, startedBy: string, startedAt: Date, id = TIMER.timerInstanceId) {
  return {
    id: "lock-1",
    babyId: "baby-1",
    activityType: kind,
    startedBy,
    startedByName: "Ana",
    startedAt: startedAt.toISOString(),
    timerData: { timerInstanceId: id, side: "left" },
  };
}

const settle = () => act(async () => new Promise(resolve => setTimeout(resolve, 50)));

describe("stopping a forgotten timer", () => {
  const originalOS = Platform.OS;

  beforeEach(async () => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: jest.fn() } as never);
    jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockUser = null;
    mockLocks = [];
    mockSelectedBaby = { id: "baby-1", name: "Baby One" };
    mockExtensionStorageData.clear();
    await AsyncStorage.clear();
    setStorageUserId(null);
    const sync = jest.requireMock("@/services/activity-sync-service");
    sync.createSleepInDatabase.mockImplementation((input: never) =>
      SleepStorageService.addSleep(input)
    );
    sync.createFeedingInDatabase.mockImplementation((input: never) =>
      FeedingStorageService.addFeeding(input)
    );
    sync.createPumpingInDatabase.mockImplementation((input: never) =>
      PumpingStorageService.addPumping(input)
    );
    sync.createTummyTimeInDatabase.mockImplementation((input: never) =>
      TummyTimeStorageService.addTummyTime(input)
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(Platform, "OS", { value: originalOS, configurable: true });
  });

  it.each(KINDS)("does not save a 41-hour %s stopped in the app without asking", async kind => {
    await storeTimer(kind, new Date(Date.now() - 41 * HOUR));
    render(<App />);
    await waitFor(() => expect(activeTimer(kind)?.isRunning).toBe(true));

    act(() => void stop(kind));
    await settle();

    expect(await entries(kind)).toEqual([]);
    expect(activeTimer(kind)?.isRunning).toBe(true);
  });

  it.each(KINDS)("does not save a 41-hour %s stopped outside the app without asking", async kind => {
    await storeTimer(kind, new Date(Date.now() - 41 * HOUR));
    queueExternalStop(kind, new Date(Date.now() - HOUR));
    render(<App />);
    await settle();

    expect(await entries(kind)).toEqual([]);
    expect(queuedCommands()).toHaveLength(1);
  });

  it.each(KINDS)("does not save the other parent's 41-hour %s without asking", async kind => {
    mockUser = { id: "user-1", householdId: "household-1" };
    setStorageUserId("user-1");
    mockLocks = [
      {
        id: "lock-1",
        babyId: "baby-1",
        activityType: kind,
        startedBy: "user-2",
        startedByName: "Ana",
        startedAt: new Date(Date.now() - 41 * HOUR).toISOString(),
        timerData: { timerInstanceId: TIMER.timerInstanceId, side: "left" },
      },
    ];
    render(<App />);
    await settle();

    act(() => void stopRemote(kind));
    await settle();

    expect(await entries(kind)).toEqual([]);
  });

  it.each([
    ["sleep", 15.9],
    ["feeding", 3.9],
    ["pumping", 3.9],
    ["tummy_time", 3.9],
  ] as const)("saves a %s of %s hours exactly as before", async (kind, hours) => {
    await storeTimer(kind, new Date(Date.now() - hours * HOUR));
    render(<App />);
    await waitFor(() => expect(activeTimer(kind)?.isRunning).toBe(true));

    await act(async () => void (await stop(kind)));

    const saved = await entries(kind);
    expect(saved).toHaveLength(1);
    expect(saved[0].durationSeconds).toBeGreaterThanOrEqual(hours * 3600);
    expect(activeTimer(kind)).toBeNull();
  });

  describe("after the parent answers", () => {
    it.each(KINDS)("saves a %s once with the chosen end", async kind => {
      const startedAt = new Date(Date.now() - 41 * HOUR);
      await storeTimer(kind, startedAt);
      render(<App />);
      await waitFor(() => expect(activeTimer(kind)?.isRunning).toBe(true));
      let result: unknown;
      act(() => void stop(kind).then(value => (result = value)));
      await settle();

      const endTime = new Date(startedAt.getTime() + HOUR / 2);
      await answer({ type: "end", endTime });
      await answer({ type: "end", endTime: new Date(endTime.getTime() + 60_000) });

      const saved = await entries(kind);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        startedAt: startedAt.toISOString(),
        endedAt: endTime.toISOString(),
        durationSeconds: 1800,
      });
      expect(result).toMatchObject({ id: saved[0].id });
      expect(activeTimer(kind)).toBeNull();
      expect(await storedTimer(kind)).toBeNull();
      expect(getCurrentLongTimerQuestion()).toBeNull();
    });

    it("keeps the pumped amount and shortens the minutes per side", async () => {
      const startedAt = new Date(Date.now() - 5 * HOUR);
      await storeTimer("pumping", startedAt);
      render(<App />);
      await waitFor(() => expect(activeTimer("pumping")?.isRunning).toBe(true));
      act(() => void stop("pumping"));
      await settle();
      await answer({ type: "end", endTime: new Date(startedAt.getTime() + HOUR / 2) });

      expect(await entries("pumping")).toEqual([
        expect.objectContaining({
          volumeMl: 80,
          durationSeconds: 1800,
          leftDurationSeconds: 1800,
        }),
      ]);
    });

    it("saves a 20-hour sleep unchanged when it is correct", async () => {
      await storeTimer("sleep", new Date(Date.now() - 20 * HOUR));
      render(<App />);
      await waitFor(() => expect(activeTimer("sleep")?.isRunning).toBe(true));
      act(() => void stop("sleep"));
      await settle();
      const { stoppedAt } = getCurrentLongTimerQuestion()!;
      await answer({ type: "correct" });

      const [saved] = await entries("sleep");
      expect(saved.endedAt).toBe(stoppedAt.toISOString());
      expect(saved.durationSeconds).toBeGreaterThanOrEqual(20 * 3600);
    });

    it.each(KINDS)("discards a %s for good", async kind => {
      await storeTimer(kind, new Date(Date.now() - 41 * HOUR));
      const app = render(<App />);
      await waitFor(() => expect(activeTimer(kind)?.isRunning).toBe(true));
      act(() => void stop(kind));
      await settle();
      await answer({ type: "discard" });
      expect(activeTimer(kind)).toBeNull();

      app.unmount();
      render(<App />);
      await settle();
      expect(activeTimer(kind)).toBeNull();
      expect(await entries(kind)).toEqual([]);
    });

    it.each(KINDS)("keeps a %s running when the parent leaves the question", async kind => {
      await storeTimer(kind, new Date(Date.now() - 41 * HOUR));
      render(<App />);
      await waitFor(() => expect(activeTimer(kind)?.isRunning).toBe(true));
      let result: unknown;
      act(() => void stop(kind).then(value => (result = value)));
      await settle();
      act(() => leaveLongTimerQuestion(TIMER.timerInstanceId));
      await settle();

      expect(result).toBe("kept");
      expect(activeTimer(kind)).toMatchObject({ isRunning: true, isPaused: false });
      expect(await storedTimer(kind)).not.toBeNull();
      expect(await entries(kind)).toEqual([]);

      act(() => void stop(kind));
      await settle();
      expect(getCurrentLongTimerQuestion()?.timerInstanceId).toBe(TIMER.timerInstanceId);
    });

    it("asks once when a stop is pressed twice", async () => {
      await storeTimer("sleep", new Date(Date.now() - 41 * HOUR));
      render(<App />);
      await waitFor(() => expect(activeTimer("sleep")?.isRunning).toBe(true));
      act(() => {
        void stop("sleep");
        void stop("sleep");
      });
      await settle();
      await answer({ type: "end", endTime: new Date(Date.now() - 40 * HOUR) });
      expect(getCurrentLongTimerQuestion()).toBeNull();
      expect(await entries("sleep")).toHaveLength(1);
    });

    it("asks again after a failed save and then uses the new answer", async () => {
      signIn();
      const startedAt = new Date(Date.now() - 41 * HOUR);
      mockLocks = [lockFor("sleep", "user-1", startedAt)];
      await storeTimer("sleep", startedAt);
      jest
        .requireMock("@/services/activity-sync-service")
        .createSleepInDatabase.mockRejectedValueOnce(new Error("disk full"));
      render(<App />);
      await waitFor(() => expect(activeTimer("sleep")?.isRunning).toBe(true));
      act(() => void stop("sleep"));
      await settle();

      await act(async () => {
        await expect(
          answerLongTimerQuestion(TIMER.timerInstanceId, {
            type: "end",
            endTime: new Date(startedAt.getTime() + HOUR),
          })
        ).rejects.toThrow("disk full");
      });
      expect(getCurrentLongTimerQuestion()?.hasFailed).toBe(true);
      expect(activeTimer("sleep")?.isRunning).toBe(true);

      const endTime = new Date(startedAt.getTime() + 2 * HOUR);
      await answer({ type: "end", endTime });
      expect(await entries("sleep")).toEqual([
        expect.objectContaining({ endedAt: endTime.toISOString() }),
      ]);
    });

    it("closes the question without saving when the baby changes", async () => {
      await storeTimer("sleep", new Date(Date.now() - 41 * HOUR));
      const app = render(<App />);
      await waitFor(() => expect(activeTimer("sleep")?.isRunning).toBe(true));
      act(() => void stop("sleep"));
      await settle();
      mockSelectedBaby = { id: "baby-2", name: "Baby Two" };
      app.rerender(<App />);
      await settle();

      expect(getCurrentLongTimerQuestion()).toBeNull();
      expect(await storedTimer("sleep")).not.toBeNull();
      expect(await entries("sleep")).toEqual([]);
    });
  });

  describe("a stop from outside the app", () => {
    it.each(KINDS)("asks about a %s again after a restart and saves it once", async kind => {
      const startedAt = new Date(Date.now() - 41 * HOUR);
      const stoppedAt = new Date(Date.now() - HOUR);
      await storeTimer(kind, startedAt);
      queueExternalStop(kind, stoppedAt, kind === "pumping" ? 120 : undefined);
      const app = render(<App />);
      await settle();
      expect(isStoppedLongTimer(TIMER.timerInstanceId)).toBe(true);

      app.unmount();
      expect(getCurrentLongTimerQuestion()).toBeNull();
      expect(queuedCommands()).toHaveLength(1);
      render(<App />);
      await settle();
      expect(getCurrentLongTimerQuestion()).toMatchObject({ stoppedAt });

      const endTime = new Date(startedAt.getTime() + HOUR / 2);
      await answer({ type: "end", endTime });
      await settle();
      expect(queuedCommands()).toEqual([]);
      const saved = await entries(kind);
      expect(saved).toHaveLength(1);
      expect(saved[0].endedAt).toBe(endTime.toISOString());
      if (kind === "pumping") expect(saved[0]).toMatchObject({ volumeMl: 120 });
      expect(activeTimer(kind)).toBeNull();
    });

    it("clears the queued stop after a discard", async () => {
      await storeTimer("feeding", new Date(Date.now() - 41 * HOUR));
      queueExternalStop("feeding", new Date(Date.now() - HOUR));
      render(<App />);
      await settle();
      await answer({ type: "discard" });
      await settle();
      expect(queuedCommands()).toEqual([]);
      expect(await entries("feeding")).toEqual([]);
      expect(activeTimer("feeding")).toBeNull();
    });

    it("keeps the timer while the widget has already removed it from the server", async () => {
      signIn();
      const startedAt = new Date(Date.now() - 41 * HOUR);
      mockLocks = [lockFor("sleep", "user-1", startedAt)];
      await storeTimer("sleep", startedAt);
      const app = render(<App />);
      await waitFor(() => expect(activeTimer("sleep")?.lockState).toBe("owned"));
      act(() => void sleep.stopSleep(new Date(Date.now() - HOUR)));
      await settle();
      mockLocks = [];
      app.rerender(<App />);
      await settle();
      expect(activeTimer("sleep")?.isRunning).toBe(true);

      await answer({ type: "end", endTime: new Date(startedAt.getTime() + HOUR) });
      expect(await entries("sleep")).toHaveLength(1);
    });
  });

  describe("with two parents", () => {
    it.each(KINDS)("saves the other parent's %s with the chosen end", async kind => {
      signIn();
      const startedAt = new Date(Date.now() - 41 * HOUR);
      mockLocks = [lockFor(kind, "user-2", startedAt)];
      render(<App />);
      await settle();
      act(() => void stopRemote(kind));
      await settle();
      const endTime = new Date(startedAt.getTime() + HOUR / 2);
      await answer({ type: "end", endTime });

      const saved = await entries(kind);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        endedAt: endTime.toISOString(),
        durationSeconds: 1800,
      });
    });

    it("discards the other parent's timer on the server", async () => {
      signIn();
      const startedAt = new Date(Date.now() - 41 * HOUR);
      mockLocks = [lockFor("sleep", "user-2", startedAt)];
      render(<App />);
      await settle();
      act(() => void stopRemote("sleep"));
      await settle();
      await answer({ type: "discard" });
      expect(
        jest.requireMock("@/services/active-timer-service").releaseTimerLockDurably
      ).toHaveBeenCalledWith(
        "baby-1", "sleep", "user-1", TIMER.timerInstanceId, startedAt.toISOString()
      );
      expect(await entries("sleep")).toEqual([]);
    });

    it("closes the question when the other parent has already saved the entry", async () => {
      signIn();
      const startedAt = new Date(Date.now() - 41 * HOUR);
      mockLocks = [lockFor("sleep", "user-1", startedAt)];
      await storeTimer("sleep", startedAt);
      render(<App />);
      await waitFor(() => expect(activeTimer("sleep")?.isRunning).toBe(true));
      act(() => void stop("sleep"));
      await settle();
      const { activityId } = getCurrentLongTimerQuestion()!;
      const endedAt = new Date(startedAt.getTime() + HOUR);
      await act(async () => {
        await sleep.addSleep({
          id: activityId,
          babyId: "baby-1",
          type: "nap",
          startedAt,
          endedAt,
          durationSeconds: 3600,
        } as never);
      });
      await settle();

      expect(getCurrentLongTimerQuestion()).toBeNull();
      expect(activeTimer("sleep")).toBeNull();
      expect(await entries("sleep")).toEqual([
        expect.objectContaining({ id: activityId, endedAt: endedAt.toISOString() }),
      ]);
    });

    it.each(KINDS)("asks about a %s that lost to the other parent's timer", async kind => {
      signIn();
      const startedAt = new Date(Date.now() - 41 * HOUR);
      mockLocks = [lockFor(kind, "user-2", new Date(Date.now() - HOUR), "timer-2")];
      jest
        .requireMock("@/services/active-timer-service")
        .acquireTimerLock.mockResolvedValue({
          success: false,
          lockHolderId: "user-2",
          lockHolderName: "Ana",
        });
      await storeTimer(kind, startedAt, { lockState: "offline" });
      render(<App />);
      await settle();
      expect(await entries(kind)).toEqual([]);
      expect(getCurrentLongTimerQuestion()).toMatchObject({
        activityType: kind,
        stoppedElsewhere: true,
      });

      const endTime = new Date(startedAt.getTime() + HOUR / 2);
      await answer({ type: "end", endTime });
      expect(await entries(kind)).toEqual([
        expect.objectContaining({ endedAt: endTime.toISOString() }),
      ]);
      expect(activeTimer(kind)).toBeNull();
      expect(Alert.alert).toHaveBeenCalled();
    });
  });
});

describe("moving the start of a running session with two side switches", () => {
  beforeEach(async () => {
    jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: jest.fn() } as never);
    mockUser = null;
    mockLocks = [];
    mockExtensionStorageData.clear();
    await AsyncStorage.clear();
    setStorageUserId(null);
  });
  // left 10 min, right 10 min, left 5 min; then the start is moved 10 minutes earlier.
  // The added time belongs to the left side: left 25 min, right 10 min.
  it.each(["feeding", "pumping"] as Kind[])("%s", async kind => {
    const MIN = 60_000;
    const startedAt = new Date(Date.now() - 25 * MIN);
    await storeTimer(kind, startedAt, {
      leftAccumulatedSeconds: 600, rightAccumulatedSeconds: 600,
      currentSideStartedAt: new Date(startedAt.getTime() + 20 * MIN).toISOString(),
      isPaused: false, totalPausedMs: 0, firstSide: "left",
    });
    render(<App />);
    await waitFor(() => expect(activeTimer(kind)?.isRunning).toBe(true));
    const newStart = new Date(startedAt.getTime() - 10 * MIN);
    await act(async () => {
      await (kind === "feeding"
        ? feeding.editBreastfeedingStartTime(newStart)
        : pumping.editPumpingStartTime(newStart));
    });
    await act(async () => {
      await stop(kind);
    });
    const [saved] = (await entries(kind)) as { leftDurationSeconds?: number; rightDurationSeconds?: number }[];
    const round = (n?: number) => Math.round((n ?? 0) / 60);
    expect({ left: round(saved.leftDurationSeconds), right: round(saved.rightDurationSeconds) }).toEqual({ left: 25, right: 10 });
  });
});
