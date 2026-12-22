import { PumpingStorageService, type StoredPumpingEntry } from "@/services/pumping-storage";
jest.mock("@/services/live-activity-push-token-service", () => ({
  startLiveActivityPushTokenSync: jest.fn(() => jest.fn()),
}));
import React from "react";
import { createTummyTimeTimerAdapter } from "@/services/timer-adapters/tummy-time-timer-adapter";
import type { StoredTummyTimeEntry } from "@/services/tummyTime-storage";
import { act, render } from "@testing-library/react-native";

const START = new Date("2026-08-06T10:00:00.000Z");
const PAUSED_AT = new Date("2026-08-06T10:30:00.000Z");

function makeTimerState(isPaused: boolean) {
  const shared = {
    isRunning: true,
    isPaused,
    startTime: START,
    pausedAt: isPaused ? PAUSED_AT : undefined,
    totalPausedMs: 10 * 60 * 1000,
  };

  return {
    feeding: { ...shared, timerInstanceId: "feeding-1", side: "left", lockState: "offline" },
    sleep: {
      ...shared,
      timerInstanceId: "sleep-1",
      sleepType: "nap",
      morningClassification: "automatic",
      lockState: "offline",
    },
    pumping: { ...shared, timerInstanceId: "pumping-1", side: "both", lockState: "accountless" },
    tummyTime: { ...shared, timerInstanceId: "tummy-1", lockState: "owned" },
  };
}

type MockTimerState = ReturnType<typeof makeTimerState>;
let mockTimerState: Omit<MockTimerState, "sleep"> & {
  sleep: MockTimerState["sleep"] | null;
} = makeTimerState(false);
let mockTick = 0;
let mockPumpings: StoredPumpingEntry[] = [];
let mockTummyTimes: StoredTummyTimeEntry[] = [];
const mockUseTimeRefresh = jest.fn(() => mockTick);
let mockBaby: { id: string; name: string; birthDate?: string } = {
  id: "baby-1",
  name: "Sofi",
};
let mockWakeWindowConfig: Record<string, unknown> | null = null;
let mockUser: { id: string; householdId?: string } = { id: "user-1" };
let mockSleepLoading = false;
const mockRpc = jest.fn().mockResolvedValue({ data: true, error: null });
let mockLocks: Array<{
  babyId: string;
  activityType: string;
  startedAt: string;
  startedBy: string;
  startedByName: string;
  timerData: Record<string, unknown>;
}> = [];

jest.mock("@/hooks/useTimeRefresh", () => ({
  useTimeRefresh: (intervalMs: number | null) => mockUseTimeRefresh(intervalMs),
}));

jest.mock("@/services/supabase", () => ({
  supabase: { rpc: (...args: unknown[]) => mockRpc(...args) },
}));

jest.mock("./baby-context", () => ({
  useBaby: () => ({ selectedBaby: mockBaby }),
}));

jest.mock("./feeding-context", () => ({
  useFeeding: () => ({
    feedings: [],
    activeTimer: mockTimerState.feeding,
    getLastFeeding: () => null,
  }),
}));

jest.mock("./sleep-context", () => ({
  useSleep: () => ({
    sleeps: [],
    activeTimer: mockTimerState.sleep,
    dailyGoalMinutes: 0,
    wakeWindowConfig: mockWakeWindowConfig,
    getCurrentNapSlot: () => null,
    getCompletedNapsSinceNightSleep: () => 0,
    pendingMorningConfirmations: [],
    sleepPredictionModel: null,
    isComputingModel: false,
    isLoading: mockSleepLoading,
    qualifyingDayCount: 0,
    predictionBannerDismissed: false,
    selectedNapCount: null,
    selectedNapCountLoaded: true,
    newbornNapOptIn: false,
    babyBinding: { babyId: "baby-1", status: "ready" },
  }),
}));

jest.mock("./diaper-context", () => ({
  useDiaper: () => ({
    getTodaysCounts: () => ({ wet: 0, dirty: 0, mixed: 0 }),
    getLastDiaper: () => null,
  }),
}));

jest.mock("./pumping-context", () => ({
  usePumping: () => ({ pumpings: mockPumpings, activeTimer: mockTimerState.pumping }),
}));

jest.mock("./growth-context", () => ({
  useGrowth: () => ({ measurements: [] }),
}));

jest.mock("./tummyTime-context", () => ({
  useTummyTime: () => ({
    tummyTimes: mockTummyTimes,
    activeTimer: mockTimerState.tummyTime,
    dailyGoalSeconds: 0,
  }),
}));

jest.mock("./active-timers-context", () => ({
  useActiveTimers: () => ({ locks: mockLocks }),
}));

jest.mock("./auth-context", () => ({
  useAuth: () => ({ user: mockUser, session: null }),
}));

jest.mock("./time-format-context", () => ({
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("@/services/widget-data-service", () => ({
  updateWidgetData: jest.fn(),
  writeAuthToAppGroup: jest.fn(),
  writeSupabaseConfigToAppGroup: jest.fn(),
  readPendingWidgetPauseToggle: jest.fn().mockResolvedValue(null),
  readLiveActivityPushToken: jest.fn().mockResolvedValue(null),
  readPushToStartToken: jest.fn().mockResolvedValue(null),
}));

jest.mock("@/services/widget-push-token-service", () => ({
  syncWidgetPushToken: jest.fn(),
}));

jest.mock("@/services/external-timer-command-service", () => ({
  acknowledgeExternalTimerCommand: jest.fn(),
  readExternalTimerCommands: jest.fn().mockResolvedValue([]),
}));

jest.mock("@/services/live-activity-service", () => ({
  registerPushToStart: jest.fn(),
}));

jest.mock("@/services/active-timer-service", () => ({}));
jest.mock("@/services/timer-completion-service", () => ({}));
jest.mock("@/services/timer-lock-reconciliation", () => ({}));
jest.mock("@/services/timer-stop-coordinator", () => ({}));
jest.mock("@/services/timer-conflict-notice", () => ({}));

import { updateWidgetData } from "@/services/widget-data-service";
import { WidgetProvider, useWidget } from "./widget-context";

const CONFIGURED_WAKE_WINDOWS = {
  enabled: true,
  napCount: 3,
  slots: [],
  source: "age_based",
  dayStartHour: 6,
  dayEndHour: 19,
  dayBoundariesConfigured: true,
  napContinuationMinutes: 25,
};

let capturedJson: string | null = null;

function CaptureWidgetData() {
  const widget = useWidget();
  capturedJson = widget.getWidgetDataJson();
  return null;
}

function activeTimers() {
  render(
    <WidgetProvider>
      <CaptureWidgetData />
    </WidgetProvider>
  );

  const parsed = JSON.parse(capturedJson!);
  return {
    timers: parsed.activeTimers as Array<{
      type: string;
      startTime: string;
      accumulatedSeconds?: number;
      isPaused?: boolean;
      isRemote?: boolean;
      lockState?: string;
    }>,
    root: parsed as {
      localAsOf?: string;
      updatedAt?: string;
      timeFormat?: string;
      sleepPrediction?: { state: string; predictedAt?: string };
    },
  };
}

describe("WidgetProvider saved sleep prediction", () => {
  const show = async () => {
    const view = render(<WidgetProvider><CaptureWidgetData /></WidgetProvider>);
    await act(() => jest.advanceTimersByTimeAsync(1000));
    view.unmount();
  };

  beforeEach(() => {
    jest.useFakeTimers();
    mockRpc.mockClear();
    mockTimerState = makeTimerState(false);
    mockLocks = [];
    mockBaby = { id: "baby-1", name: "Sofi", birthDate: "2026-01-01" };
    mockWakeWindowConfig = CONFIGURED_WAKE_WINDOWS;
    mockUser = { id: "user-1", householdId: "household-1" };
  });
  afterEach(() => {
    mockUser = { id: "user-1" };
    mockSleepLoading = false;
    jest.useRealTimers();
  });

  it("sends the card's result to the server for reminders", async () => {
    await show();
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith("save_sleep_prediction", expect.objectContaining({
      p_baby_id: "baby-1", p_kind: null, p_predicted_at: null,
    }));
  });

  it("sends nothing while sleeps load or without a household", async () => {
    mockSleepLoading = true;
    await show();
    mockSleepLoading = false;
    mockUser = { id: "user-1" };
    await show();
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe("WidgetProvider running timer payload", () => {
  beforeEach(() => {
    mockUseTimeRefresh.mockClear();
    (updateWidgetData as jest.Mock).mockClear();
    mockTick = 0;
    mockPumpings = [];
    mockTummyTimes = [];
    mockTimerState = makeTimerState(false);
    mockLocks = [];
    mockBaby = { id: "baby-1", name: "Sofi" };
    mockWakeWindowConfig = null;
    capturedJson = null;
  });

  it("publishes an amount-only session without starting a widget timer", async () => {
    const start = new Date();
    mockPumpings = [await PumpingStorageService.addPumping({ babyId: "baby-1", startedAt: start, side: "both", volumeMl: 90 })];
    mockTimerState.pumping.isRunning = false;
    const { timers } = activeTimers();
    expect(timers.some(timer => timer.type === "pumping")).toBe(false);
    expect(JSON.parse(capturedJson!).activities.pumping).toEqual({
      lastTime: start.toISOString(), todayVolumeMl: 90, sessionCount: 1, lastSide: "both",
    });
  });

  it("publishes active tummy-time minutes from a saved paused session", () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 7, 14, 13, 0));
    try {
      const endedAt = new Date();
      endedAt.setHours(12, 30, 0, 0);
      const startedAt = new Date(endedAt.getTime() - 30 * 60 * 1000);
      const input = createTummyTimeTimerAdapter({
        babyId: "baby-1",
        dispatchRestoreTimer: jest.fn(),
      }).buildRecord(startedAt, endedAt, {
        isPaused: false,
        totalPausedMs: 600_000,
      });
      mockTummyTimes = [
        {
          ...input,
          id: "paused-tummy",
          startedAt: startedAt.toISOString(),
          endedAt: endedAt.toISOString(),
          createdAt: endedAt.toISOString(),
          updatedAt: endedAt.toISOString(),
        },
      ];
      activeTimers();
      expect(JSON.parse(capturedJson!).activities.tummyTime.todayMinutes).toBe(20);
    } finally {
      jest.useRealTimers();
    }
  });

  it("publishes the app clock preference for native prediction labels", () => {
    const { root } = activeTimers();

    expect(root.timeFormat).toBe("24h");
    expect(root.sleepPrediction).toEqual({ state: "blank" });
  });

  it("does not run a minute refresh for a card state time alone cannot change", () => {
    activeTimers();

    expect(mockUseTimeRefresh).toHaveBeenCalledWith(null);
  });

  it("runs a minute refresh while a blank payload can still reach nighttime", () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 7, 14, 10, 0, 0));
    mockTimerState = { ...makeTimerState(false), sleep: null };
    mockBaby = { id: "baby-1", name: "Sofi", birthDate: "2025-12-01" };
    mockWakeWindowConfig = { ...CONFIGURED_WAKE_WINDOWS };

    const { root } = activeTimers();

    expect(root.sleepPrediction).toEqual({ state: "blank" });
    expect(mockUseTimeRefresh).toHaveBeenCalledWith(60_000);

    jest.useRealTimers();
  });

  it("writes to the App Group when only the sleep prediction changed", async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 7, 14, 10, 0, 0));
    mockTimerState = { ...makeTimerState(false), sleep: null };
    mockBaby = { id: "baby-1", name: "Sofi", birthDate: "2025-12-01" };
    mockWakeWindowConfig = { ...CONFIGURED_WAKE_WINDOWS };

    const tree = () => (
      <WidgetProvider>
        <CaptureWidgetData />
      </WidgetProvider>
    );
    const { rerender } = render(tree());
    await act(async () => {
      jest.advanceTimersByTime(200);
    });

    const writes = (updateWidgetData as jest.Mock).mock.calls;
    expect(writes).toHaveLength(1);
    expect(writes[0][0].sleepPrediction).toEqual({ state: "blank" });

    // Only the clock moves: no sleep, timer or token changes with it.
    jest.setSystemTime(new Date(2026, 7, 14, 19, 0, 0));
    mockTick += 1;
    rerender(tree());
    await act(async () => {
      jest.advanceTimersByTime(200);
    });

    expect(writes).toHaveLength(2);
    expect(writes[1][0].sleepPrediction).toMatchObject({ state: "nighttime" });

    jest.useRealTimers();
  });

  it("keeps the real start after a pause is resumed for every timer type", () => {
    const { timers } = activeTimers();

    expect(timers.map(({ type, startTime }) => ({ type, startTime }))).toEqual([
      { type: "feeding", startTime: START.toISOString() },
      { type: "sleep", startTime: START.toISOString() },
      { type: "pumping", startTime: START.toISOString() },
      { type: "tummyTime", startTime: START.toISOString() },
    ]);
  });

  it("sends the resumed-pause total a running breast feeding, pumping or tummy time timer leaves out", () => {
    mockLocks = ["feeding", "sleep", "pumping", "tummy_time"].map(
      (activityType) => ({
        babyId: "baby-1",
        activityType,
        startedAt: START.toISOString(),
        startedBy: "user-2",
        startedByName: "Other caregiver",
        timerData: { isPaused: false, totalPausedMs: 600_999 },
      })
    );

    const { timers } = activeTimers();
    const pauseTotals = timers.map(({ type, isRemote, excludedPauseSeconds }) => ({
      type,
      isRemote: isRemote === true,
      excludedPauseSeconds,
    }));

    expect(pauseTotals).toEqual([false, true].flatMap((isRemote) => [
      { type: "feeding", isRemote, excludedPauseSeconds: 600 },
      { type: "sleep", isRemote, excludedPauseSeconds: undefined },
      { type: "pumping", isRemote, excludedPauseSeconds: 600 },
      { type: "tummyTime", isRemote, excludedPauseSeconds: 600 },
    ]));
  });

  it("omits pause timestamps from the widget snapshot while preserving paused displays", () => {
    mockTimerState = makeTimerState(true);
    const timers = activeTimers().timers;
    for (const timer of timers) {
      expect(timer).not.toHaveProperty("pausedAt");
      expect(timer.isPaused).toBe(true);
      expect(timer.accumulatedSeconds).toBe(timer.type === "sleep" ? 30 * 60 : 20 * 60);
    }
  });

  it("freezes a paused timer at what a stop would save, keeping the real start", () => {
    mockTimerState = makeTimerState(true);

    const { timers } = activeTimers();

    expect(timers.map(({ type, startTime, accumulatedSeconds }) => ({
      type,
      startTime,
      accumulatedSeconds,
    }))).toEqual([
      { type: "feeding", startTime: START.toISOString(), accumulatedSeconds: 20 * 60 },
      { type: "sleep", startTime: START.toISOString(), accumulatedSeconds: 30 * 60 },
      { type: "pumping", startTime: START.toISOString(), accumulatedSeconds: 20 * 60 },
      { type: "tummyTime", startTime: START.toISOString(), accumulatedSeconds: 20 * 60 },
    ]);
  });

  it("freezes a remotely owned paused timer at what a stop would save, keeping the real start", () => {
    mockLocks = ["feeding", "sleep", "pumping", "tummy_time"].map(
      (activityType) => ({
        babyId: "baby-1",
        activityType,
        startedAt: START.toISOString(),
        startedBy: "user-2",
        startedByName: "Other caregiver",
        timerData: { isPaused: true, pausedAt: PAUSED_AT.toISOString(), totalPausedMs: 600_000 },
      })
    );

    const timers = activeTimers().timers.filter(({ isRemote }) => isRemote);

    expect(timers.map(({ type, startTime, accumulatedSeconds }) => ({
      type,
      startTime,
      accumulatedSeconds,
    }))).toEqual([
      { type: "feeding", startTime: START.toISOString(), accumulatedSeconds: 20 * 60 },
      { type: "sleep", startTime: START.toISOString(), accumulatedSeconds: 30 * 60 },
      { type: "pumping", startTime: START.toISOString(), accumulatedSeconds: 20 * 60 },
      { type: "tummyTime", startTime: START.toISOString(), accumulatedSeconds: 20 * 60 },
    ]);
  });

  it("stamps the local write and propagates each timer's lockState", () => {
    const { timers, root } = activeTimers();

    expect(root.localAsOf).toBe(root.updatedAt);
    expect(root.localAsOf).toBeTruthy();
    expect(timers.map(({ type, lockState }) => ({ type, lockState }))).toEqual([
      { type: "feeding", lockState: "offline" },
      { type: "sleep", lockState: "offline" },
      { type: "pumping", lockState: "accountless" },
      { type: "tummyTime", lockState: "owned" },
    ]);
  });
});
