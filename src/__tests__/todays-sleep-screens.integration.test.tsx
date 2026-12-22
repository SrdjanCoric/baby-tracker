import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { Text } from "react-native";
import { SleepStatsContainer } from "@/components/stats/sleep/SleepStatsContainer";
import { SleepProvider, useSleep } from "@/contexts/sleep-context";
import { WidgetProvider, useWidget } from "@/contexts/widget-context";
import { SleepStorageService } from "@/services/sleep-storage";
import { formatDuration } from "@/utils/time";

// Home, the widget and the Statistics Day view must show the same "today's sleep".
// The sleep provider, the widget provider and the Statistics screen here are the real ones.

const mockBaby = { id: "baby-1", name: "Sofi", birthDate: "2026-01-01" };
const mockNone = { activeTimer: null };

jest.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => undefined },
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/contexts/baby-context", () => ({ useBaby: () => ({ selectedBaby: mockBaby }) }));
jest.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: null, session: null }) }));
jest.mock("@/contexts/sync-context", () => ({
  useSync: () => ({
    foregroundRefreshKey: 0,
    subscribeToRemoteChanges: () => () => undefined,
    registerForegroundRefreshLoader: () => () => undefined,
  }),
}));
const mockLocks = {
  locks: [],
  isLoading: false,
  getLockForActivity: () => null,
  removeLock: jest.fn(),
  refreshLocks: jest.fn().mockResolvedValue(undefined),
};
jest.mock("@/contexts/active-timers-context", () => ({ useActiveTimers: () => mockLocks }));
jest.mock("@/contexts/time-format-context", () => ({
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));
jest.mock("@/contexts/feeding-context", () => ({
  useFeeding: () => ({ ...mockNone, feedings: [], getLastFeeding: () => null }),
}));
jest.mock("@/contexts/diaper-context", () => ({
  useDiaper: () => ({
    getTodaysCounts: () => ({ wet: 0, dirty: 0, mixed: 0, dry: 0 }),
    getLastDiaper: () => null,
  }),
}));
jest.mock("@/contexts/pumping-context", () => ({
  usePumping: () => ({ ...mockNone, pumpings: [] }),
}));
jest.mock("@/contexts/growth-context", () => ({ useGrowth: () => ({ measurements: [] }) }));
jest.mock("@/contexts/tummyTime-context", () => ({
  useTummyTime: () => ({ ...mockNone, tummyTimes: [], dailyGoalSeconds: 0 }),
}));
jest.mock("@/services/supabase", () => ({ supabase: { from: jest.fn() } }));
jest.mock("@/services/activity-sync-service", () => ({}));
jest.mock("@/services/push-token-service", () => ({}));
jest.mock("@/services/activity-goal-service", () => ({}));
jest.mock("@/services/widget-push-token-service", () => ({ syncWidgetPushToken: jest.fn() }));
jest.mock("@/services/live-activity-push-token-service", () => ({
  startLiveActivityPushTokenSync: jest.fn(() => jest.fn()),
}));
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
  registerPushToStart: jest.fn(),
}));

const at = (day: number, hour: number, minute = 0) => new Date(2026, 6, day, hour, minute);

let sleepState: ReturnType<typeof useSleep>;
let widgetState: ReturnType<typeof useWidget>;

function Probe() {
  sleepState = useSleep();
  widgetState = useWidget();
  return <Text testID="loading">{String(sleepState.isLoading)}</Text>;
}

async function save(startedAt: Date, endedAt?: Date) {
  await SleepStorageService.addSleep({
    babyId: mockBaby.id,
    type: "nap",
    startedAt,
    endedAt,
    durationSeconds: endedAt && (endedAt.getTime() - startedAt.getTime()) / 1000,
  });
}

async function renderScreens() {
  render(
    <SleepProvider>
      <WidgetProvider>
        <Probe />
        <SleepStatsContainer activeTab="day" />
      </WidgetProvider>
    </SleepProvider>
  );
  await waitFor(() => expect(screen.getByTestId("loading")).toHaveTextContent("false"));
  await act(async () => undefined);
}

function shownMinutes() {
  return {
    home: sleepState.getTodaysTotalSleepMinutes(),
    widget: JSON.parse(widgetState.getWidgetDataJson()!).activities.sleep.todayMinutes,
  };
}

function expectEverywhere(minutes: number) {
  expect(shownMinutes()).toEqual({ home: minutes, widget: minutes });
  expect(
    screen.getByText(`sleepPatterns.totalSleep: ${formatDuration(minutes * 60, "short")}`)
  ).toBeTruthy();
}

describe("today's sleep on every screen", () => {
  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    jest.setSystemTime(at(15, 15));
    await AsyncStorage.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("counts overlapping sleeps once", async () => {
    await save(at(15, 9), at(15, 10, 30));
    await save(at(15, 10), at(15, 11));
    await renderScreens();

    expectEverywhere(120);
  });

  it("counts only the part of the night after the day start", async () => {
    await save(at(14, 20), at(15, 7));
    await renderScreens();

    expectEverywhere(60);
  });

  it("keeps counting yesterday's sleep day before the day start", async () => {
    jest.setSystemTime(at(15, 3));
    await save(at(14, 13), at(14, 14));
    await save(at(14, 20), at(15, 2));
    await renderScreens();

    expectEverywhere(7 * 60);
  });

  it("agrees on overlap, a night across the day start and a running sleep together", async () => {
    await save(at(14, 20), at(15, 7)); // 60 minutes after 06:00
    await save(at(15, 3), at(15, 4)); // inside the night
    await save(at(15, 9), at(15, 10, 30));
    await save(at(15, 10), at(15, 11)); // 09:00 to 11:00 once
    await save(at(15, 13), at(15, 14, 20));
    await renderScreens();
    await act(async () => {
      await sleepState.startSleep("nap", at(15, 14)); // 13:00 to now once
    });

    expectEverywhere(60 + 120 + 120);
    expect(sleepState.getDailyProgress()).toBe(
      Math.floor((300 / sleepState.dailyGoalMinutes) * 100)
    );
  });

  it("stops at the pause while a running sleep is paused", async () => {
    await renderScreens();
    await act(async () => {
      await sleepState.startSleep("nap", at(15, 14));
    });
    await act(async () => {
      await sleepState.pauseSleep();
    });
    jest.setSystemTime(at(15, 16));

    expect(shownMinutes()).toEqual({ home: 60, widget: 60 });
  });

  it("shows 0 when nothing was logged today", async () => {
    await save(at(13, 9), at(13, 10));
    await renderScreens();

    expect(shownMinutes()).toEqual({ home: 0, widget: 0 });
  });
});
