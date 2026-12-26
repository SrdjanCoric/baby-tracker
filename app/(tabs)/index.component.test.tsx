import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react-native";

const mockPush = jest.fn();
const mockDismissAll = jest.fn();
let mockIsFocused = true;
let mockTimeTick = 0;
let mockRemoteLocks: Record<string, {
  startedAt: string;
  startedByName: string;
  timerData?: Record<string, unknown>;
}> = {};

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    back: jest.fn(),
    dismissAll: mockDismissAll,
  }),
}));

jest.mock("expo-router/react-navigation", () => ({
  useIsFocused: () => mockIsFocused,
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === "dashboard.nextFeedIn") return `Next feed in ${options?.time}`;
      if (key === "dashboard.goalProgress") return `${options?.current}h / ${options?.goal}h`;
      if (key === "dashboard.feedingTimeNow") return "Feeding time!";
      if (key === "common.durationHM") return `${options?.h}h ${options?.m}m`;
      if (key === "common.durationH") return `${options?.h}h`;
      if (key === "common.durationM") return `${options?.m}m`;
      const translations: Record<string, string> = {
        "feeding.title": "Feeding",
        "sleep.title": "Sleep",
        "sleep.sleeping": "Sleeping",
        "diaper.title": "Diaper",
        "pumping.title": "Pumping",
        "pumping.pumping": "Pumping",
        "tummyTime.title": "Tummy Time",
        "tummyTime.inProgress": "In Progress",
        "growth.title": "Growth",
        "milestones.title": "Milestones",
        "health.title": "Health",
        "common.now": "Now",
        "common.today": "Today",
      };
      return translations[key] || key;
    },
  }),
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("@/components", () => ({
  BabyHeader: ({ onSettingsPress }: { onSettingsPress?: () => void }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable testID="baby-header" onPress={onSettingsPress}>
        <Text>Baby Header</Text>
      </Pressable>
    );
  },
  DashboardCard: ({
    activity,
    label,
    timeSince,
    isActive,
    isStopping,
    onPress,
    onActionPress,
    onPausePress,
    progress,
    subtitle,
    secondaryInfo,
    timerStartTime,
    timerPausedAt,
  }: {
    activity: string;
    label: string;
    secondaryInfo?: string;
    timeSince?: string;
    isActive?: boolean;
    isStopping?: boolean;
    onPress?: () => void;
    onActionPress?: () => void;
    onPausePress?: () => void;
    progress?: number;
    subtitle?: string;
    timerStartTime?: number;
    timerPausedAt?: number;
  }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable testID={`dashboard-card-${activity}`} onPress={onPress}>
        <Text>{label}</Text>
        {timeSince && <Text testID={`time-since-${activity}`}>{timeSince}</Text>}
        {isActive && <Text testID={`active-${activity}`}>Active</Text>}
        {isStopping && <Text testID={`stopping-${activity}`}>Stopping</Text>}
        {progress !== undefined && <Text testID={`progress-${activity}`}>{progress}%</Text>}
        {subtitle && <Text testID={`subtitle-${activity}`}>{subtitle}</Text>}
        {secondaryInfo && <Text testID={`secondary-${activity}`}>{secondaryInfo}</Text>}
        <Text testID={`timer-start-${activity}`}>{String(timerStartTime)}</Text>
        <Text testID={`timer-paused-${activity}`}>{String(timerPausedAt)}</Text>
        <Pressable testID={`action-${activity}`} onPress={onActionPress} disabled={isStopping}>
          <Text>+</Text>
        </Pressable>
        {onPausePress && (
          <Pressable testID={`pause-${activity}`} onPress={onPausePress}>
            <Text>Pause</Text>
          </Pressable>
        )}
      </Pressable>
    );
  },
  CompactActivityRow: ({
    activity,
    label,
    isStopping,
    onPress,
    onActionPress,
    onPausePress,
    timerStartTime,
    timerPausedAt,
  }: {
    activity: string;
    label: string;
    isStopping?: boolean;
    onPress?: () => void;
    onActionPress?: () => void;
    onPausePress?: () => void;
    timerStartTime?: number;
    timerPausedAt?: number;
  }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable testID={`compact-row-${activity}`} onPress={onPress}>
        <Text>{label}</Text>
        <Text testID={`timer-start-${activity}`}>{String(timerStartTime)}</Text>
        <Text testID={`timer-paused-${activity}`}>{String(timerPausedAt)}</Text>
        {isStopping && <Text testID={`stopping-${activity}`}>Stopping</Text>}
        <Pressable testID={`action-${activity}`} onPress={onActionPress} disabled={isStopping}>
          <Text>+</Text>
        </Pressable>
        {onPausePress && (
          <Pressable testID={`pause-${activity}`} onPress={onPausePress}>
            <Text>Pause</Text>
          </Pressable>
        )}
      </Pressable>
    );
  },
  SleepPredictionCard: () => {
    const { View } = require("react-native");
    return <View testID="sleep-prediction-card" />;
  },
  LoadingState: ({ testID }: { testID?: string }) => {
    const { View } = require("react-native");
    return <View testID={testID} />;
  },
  BirthdayCelebrationModal: () => null,
  TodaySummary: ({ feedingTotal, napCount, diaperCount }: { feedingTotal?: string; napCount?: number; diaperCount?: number }) => {
    const { View, Text } = require("react-native");
    return (
      <View testID="today-summary">
        <Text testID="feeding-total">{feedingTotal}</Text>
        <Text testID="nap-count">{napCount}</Text>
        <Text testID="diaper-count">{diaperCount}</Text>
      </View>
    );
  },
}));

jest.mock("@/components/TipCarousel", () => ({
  TipCarousel: () => null,
}));

jest.mock("@/components/MilestoneCelebrationModal", () => ({
  MilestoneCelebrationModal: () => null,
}));

jest.mock("@/components/MilestoneToast", () => ({
  MilestoneToast: () => null,
}));

jest.mock("@/contexts/achievement-context", () => ({
  useAchievements: () => ({
    pendingCelebration: null,
    dismissCelebration: jest.fn(),
  }),
}));

const mockUseFeeding = jest.fn();
const mockUseSleep = jest.fn();
const mockUseDiaper = jest.fn();
const mockUsePumping = jest.fn();
const mockUseGrowth = jest.fn();
const mockUseTummyTime = jest.fn();
const mockStopRemoteFeeding = jest.fn();
const mockStopRemoteSleep = jest.fn();
const mockStopRemotePumping = jest.fn();
const mockStopRemoteTummyTime = jest.fn();
let mockFeedingReminders = { enabled: false, intervalHours: 3 };

jest.mock("@/contexts", () => ({
  useNotifications: () => ({ settings: { feedingReminders: mockFeedingReminders } }),
  useFeeding: () => mockUseFeeding(),
  useSleep: () => mockUseSleep(),
  useDiaper: () => mockUseDiaper(),
  usePumping: () => mockUsePumping(),
  useGrowth: () => mockUseGrowth(),
  useTummyTime: () => mockUseTummyTime(),
  useMilestones: () => ({
    getYesCountForAge: () => 0,
    getNotSureCountForAge: () => 0,
    getTotalCountForAge: () => 10,
    isAgeCompleted: () => false,
    getStarsEarned: () => 0,
    getCurrentAgeGroup: () => ({ key: "0-3m", label: "0-3 months" }),
    responses: [],
    refreshResponses: jest.fn(),
  }),
  useHealth: () => ({
    healthEntries: [],
    getLastHealth: () => null,
    refreshHealth: jest.fn(),
  }),
  useBaby: () => ({
    selectedBaby: { id: "baby-1", name: "Test Baby" },
  }),
  useAuth: () => ({
    session: { access_token: "test" },
    user: { id: "user-1" },
  }),
  useUnits: () => ({
    temperatureUnit: "celsius",
    volumeUnit: "ml",
    unitSystem: "metric",
  }),
  useActiveTimers: () => ({
    isLockedByOther: (_babyId: string, activityType: string) => Boolean(mockRemoteLocks[activityType]),
    getLockedByName: (_babyId: string, activityType: string) => mockRemoteLocks[activityType]?.startedByName ?? null,
    getLockForActivity: (_babyId: string, activityType: string) => mockRemoteLocks[activityType] ?? null,
    refreshLocks: jest.fn(),
  }),
  useDashboardConfig: () => ({
    config: {
      cards: [
        "feeding",
        "sleep",
        "diaper",
        "tummyTime",
        "pumping",
        "growth",
        "milestones",
        "health",
      ].map((activity) => ({ activity, visible: true })),
    },
  }),
}));

jest.mock("@/services/active-timer-service", () => ({
  toggleTimerPause: jest.fn(),
}));

jest.mock("@/utils/time", () => ({
  timeSince: (_date: Date) => "2h ago",
  formatDate: (_date: Date) => "Jan 20",
  hoursSince: (_date: Date) => 2,
  formatDuration: (_seconds: number, _format?: string) => "5m",
  formatDurationShort: jest.requireActual("@/utils/time").formatDurationShort,
}));

jest.mock("@/utils/growth-helpers", () => ({
  getGrowthTrendArrow: () => "↗",
}));

jest.mock("@/utils/temperature", () => ({
  formatTemperature: () => "36.8°C",
  getFeverStatus: () => "normal",
}));

jest.mock("@/utils/health-display", () => ({
  getHealthDisplayName: () => "Test",
}));

jest.mock("@/utils/volume", () => ({
  formatVolume: () => "100ml",
}));

jest.mock("@/constants/milestones", () => ({
  getCurrentAgeGroupKey: () => "0-3m",
  AGE_GROUPS: [{ key: "0-3m", label: "0-3 months" }],
}));

let mockShowCelebration = false;
jest.mock("@/hooks", () => ({
  useTimeRefresh: () => mockTimeTick,
  useBirthdayCelebration: () => ({
    showCelebration: mockShowCelebration,
    milestoneAge: null,
    dismiss: jest.fn(),
  }),
}));

const mockUseDailySnowfall = jest.fn((_canPlay: boolean) => ({
  isSnowing: false,
  endSnowfall: jest.fn(),
}));
jest.mock("@/hooks/useDailySnowfall", () => ({
  useDailySnowfall: (canPlay: boolean) => mockUseDailySnowfall(canPlay),
}));

let mockIsGreetingPending = false;
const mockUseNewYearGreeting = jest.fn((_options: { canShow: boolean; isPreempted: boolean }) => ({
  year: 2027,
  isVisible: false,
  isPending: mockIsGreetingPending,
  dismiss: jest.fn(),
}));
jest.mock("@/hooks/useNewYearGreeting", () => ({
  useNewYearGreeting: (options: { canShow: boolean; isPreempted: boolean }) =>
    mockUseNewYearGreeting(options),
}));
jest.mock("@/components/holiday/NewYearModal", () => ({ NewYearModal: () => null }));

let mockIsSwitchingBaby = false;
jest.mock("@/hooks/useBabyDataReady", () => ({
  useIsSwitchingBaby: () => mockIsSwitchingBaby,
}));

import HomeScreen from "./index";

describe("HomeScreen", () => {
  beforeEach(() => {
    mockIsSwitchingBaby = false;
    mockShowCelebration = false;
    mockIsGreetingPending = false;
    mockFeedingReminders = { enabled: false, intervalHours: 3 };
    jest.clearAllMocks();
    mockRemoteLocks = {};
    mockIsFocused = true;

    mockUseFeeding.mockReturnValue({
      feedings: [],
      activeTimer: null,
      getLastFeeding: () => null,
      suggestedSide: "left",
      refreshFeedings: jest.fn(),
      stopBreastfeeding: jest.fn(),
      stopRemoteBreastfeeding: mockStopRemoteFeeding,
      pauseBreastfeeding: jest.fn(),
      resumeBreastfeeding: jest.fn(),
    });

    mockUseSleep.mockReturnValue({
      sleeps: [],
      activeTimer: null,
      getLastSleep: () => null,
      getTodaysTotalSleepMinutes: () => 0,
      dailyGoalMinutes: 840,
      getDailyProgress: () => 0,
      refreshSleeps: jest.fn(),
      stopSleep: jest.fn(),
      stopRemoteSleep: mockStopRemoteSleep,
      pauseSleep: jest.fn(),
      resumeSleep: jest.fn(),
      wakeWindowConfig: null,
      getCurrentNapSlot: () => null,
      getCompletedNapsSinceNightSleep: () => 0,
    });

    mockUseDiaper.mockReturnValue({
      diapers: [],
      getTodaysCounts: () => ({ wet: 0, dirty: 0, mixed: 0, total: 0 }),
      refreshDiapers: jest.fn(),
    });

    mockUsePumping.mockReturnValue({
      pumpings: [],
      activeTimer: null,
      getLastPumping: () => null,
      getTodaysTotalVolume: () => 0,
      getLastSide: () => null,
      refreshPumpings: jest.fn(),
      stopRemotePumping: mockStopRemotePumping,
      pausePumping: jest.fn(),
      resumePumping: jest.fn(),
    });

    mockUseGrowth.mockReturnValue({
      measurements: [],
      getLastMeasurement: () => null,
      getWeightChange: () => null,
      getMeasurementHistory: () => [],
      refreshMeasurements: jest.fn(),
    });

    mockUseTummyTime.mockReturnValue({
      tummyTimes: [],
      activeTimer: null,
      getDailyProgress: () => 0,
      getTodaysTotalSeconds: () => 0,
      getTodaysSessionCount: () => 0,
      dailyGoalSeconds: 1800,
      refreshTummyTimes: jest.fn(),
      stopTummyTime: jest.fn(),
      stopRemoteTummyTime: mockStopRemoteTummyTime,
      pauseTummyTime: jest.fn(),
      resumeTummyTime: jest.fn(),
    });
  });

  describe("falling snow", () => {
    it("may play when Home is open and nothing else is going on", () => {
      render(<HomeScreen />);
      expect(mockUseDailySnowfall).toHaveBeenLastCalledWith(true);
    });

    it("waits while another caregiver's timer runs", () => {
      mockRemoteLocks = {
        sleep: { startedAt: new Date().toISOString(), startedByName: "Ana" },
      };
      render(<HomeScreen />);
      expect(mockUseDailySnowfall).toHaveBeenLastCalledWith(false);
    });

    it("waits while a birthday message is open", () => {
      mockShowCelebration = true;
      render(<HomeScreen />);
      expect(mockUseDailySnowfall).toHaveBeenLastCalledWith(false);
    });

    it("waits for the New Year message", () => {
      mockIsGreetingPending = true;
      render(<HomeScreen />);
      expect(mockUseDailySnowfall).toHaveBeenLastCalledWith(false);
    });

    it("waits while Home is not in front", () => {
      mockIsFocused = false;
      render(<HomeScreen />);
      expect(mockUseDailySnowfall).toHaveBeenLastCalledWith(false);
    });
  });

  describe("New Year message", () => {
    it("may show when Home is free", () => {
      render(<HomeScreen />);
      expect(mockUseNewYearGreeting).toHaveBeenLastCalledWith({ canShow: true, isPreempted: false });
    });

    it("never covers a running timer", () => {
      mockRemoteLocks = {
        feeding: { startedAt: new Date().toISOString(), startedByName: "Ana" },
      };
      render(<HomeScreen />);
      expect(mockUseNewYearGreeting).toHaveBeenLastCalledWith({ canShow: false, isPreempted: false });
    });

    it("gives way to a birthday message", () => {
      mockShowCelebration = true;
      render(<HomeScreen />);
      expect(mockUseNewYearGreeting).toHaveBeenLastCalledWith({ canShow: true, isPreempted: true });
    });
  });

  describe("switching babies", () => {
    it("shows a spinner instead of the cards and sleep prediction while the new baby loads", () => {
      mockIsSwitchingBaby = true;
      render(<HomeScreen />);
      expect(screen.getByTestId("baby-header")).toBeTruthy();
      expect(screen.getByTestId("baby-switch-loading")).toBeTruthy();
      expect(screen.queryByTestId("sleep-prediction-card")).toBeNull();
      expect(screen.queryByTestId("dashboard-card-sleep")).toBeNull();
      expect(screen.queryByTestId("compact-row-growth")).toBeNull();
    });

    it("shows the cards and sleep prediction when no switch is loading", () => {
      render(<HomeScreen />);
      expect(screen.queryByTestId("baby-switch-loading")).toBeNull();
      expect(screen.getByTestId("sleep-prediction-card")).toBeTruthy();
      expect(screen.getByTestId("dashboard-card-sleep")).toBeTruthy();
    });
  });

  describe("rendering", () => {
    it("renders BabyHeader", () => {
      render(<HomeScreen />);
      expect(screen.getByTestId("baby-header")).toBeTruthy();
    });

    it("renders 4 primary DashboardCards", () => {
      render(<HomeScreen />);
      expect(screen.getByTestId("dashboard-card-feeding")).toBeTruthy();
      expect(screen.getByTestId("dashboard-card-sleep")).toBeTruthy();
      expect(screen.getByTestId("dashboard-card-diaper")).toBeTruthy();
      expect(screen.getByTestId("dashboard-card-tummyTime")).toBeTruthy();
    });

    it("renders 4 compact activity rows", () => {
      render(<HomeScreen />);
      expect(screen.getByTestId("compact-row-pumping")).toBeTruthy();
      expect(screen.getByTestId("compact-row-growth")).toBeTruthy();
      expect(screen.getByTestId("compact-row-milestones")).toBeTruthy();
      expect(screen.getByTestId("compact-row-health")).toBeTruthy();
    });
  });

  describe("navigation", () => {
    it("navigates to /feeding when feeding card pressed", () => {
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("dashboard-card-feeding"));
      expect(mockPush).toHaveBeenCalledWith("/feeding");
    });

    it("navigates to /sleep when sleep card pressed", () => {
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("dashboard-card-sleep"));
      expect(mockPush).toHaveBeenCalledWith("/sleep");
    });

    it("navigates to /diaper when diaper card pressed", () => {
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("dashboard-card-diaper"));
      expect(mockPush).toHaveBeenCalledWith("/diaper");
    });

    it("navigates to /pumping when pumping compact row pressed", () => {
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("compact-row-pumping"));
      expect(mockPush).toHaveBeenCalledWith("/pumping");
    });

    it("navigates to /tummyTime when tummyTime card pressed", () => {
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("dashboard-card-tummyTime"));
      expect(mockPush).toHaveBeenCalledWith("/tummyTime");
    });

    it("navigates to /growth when growth compact row pressed", () => {
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("compact-row-growth"));
      expect(mockPush).toHaveBeenCalledWith("/growth");
    });

    it("navigates to /settings when settings pressed", () => {
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("baby-header"));
      expect(mockPush).toHaveBeenCalledWith("/settings");
    });

    // Regression: a second tap landing while the first push was still committing
    // used to reach the unfocused branch and dispatch POP_TO_TOP against a screen
    // that was still attaching, crashing with "No view found for id ... for
    // fragment ScreenStackFragment".
    it("ignores a second press while the first navigation is still in flight", () => {
      render(<HomeScreen />);

      fireEvent.press(screen.getByTestId("dashboard-card-feeding"));
      fireEvent.press(screen.getByTestId("dashboard-card-feeding"));

      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(mockDismissAll).not.toHaveBeenCalled();
    });

    it("does not dismiss the stack when a second press lands after focus is lost", () => {
      const { rerender } = render(<HomeScreen />);

      fireEvent.press(screen.getByTestId("dashboard-card-feeding"));
      mockIsFocused = false;
      rerender(<HomeScreen />);
      fireEvent.press(screen.getByTestId("dashboard-card-sleep"));

      expect(mockPush).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith("/feeding");
      expect(mockDismissAll).not.toHaveBeenCalled();
    });

    // The unfocused branch still has to recover a stale stack on a cold start,
    // which is what it was added for.
    it("still dismisses a stale stack when the first press lands unfocused", () => {
      mockIsFocused = false;
      render(<HomeScreen />);

      fireEvent.press(screen.getByTestId("dashboard-card-feeding"));

      expect(mockDismissAll).toHaveBeenCalledTimes(1);
    });

    it("navigates again once the screen regains focus", () => {
      const { rerender } = render(<HomeScreen />);

      fireEvent.press(screen.getByTestId("dashboard-card-feeding"));
      mockIsFocused = false;
      rerender(<HomeScreen />);
      mockIsFocused = true;
      rerender(<HomeScreen />);
      fireEvent.press(screen.getByTestId("dashboard-card-sleep"));

      expect(mockPush).toHaveBeenCalledTimes(2);
      expect(mockPush).toHaveBeenLastCalledWith("/sleep");
    });
  });

  describe("active state", () => {
    it("wires remote stop and pause controls for all four timer cards", () => {
      const startedAt = "2026-08-06T10:00:00.000Z";
      for (const activityType of ["feeding", "sleep", "pumping", "tummy_time"]) {
        mockRemoteLocks[activityType] = {
          startedAt,
          startedByName: "Other caregiver",
          timerData: { timerInstanceId: `timer-${activityType}`, isPaused: false },
        };
      }

      render(<HomeScreen />);

      for (const activity of ["feeding", "sleep", "pumping", "tummyTime"]) {
        fireEvent.press(screen.getByTestId(`pause-${activity}`));
        fireEvent.press(screen.getByTestId(`action-${activity}`));
      }

      const activeTimerService = jest.requireMock(
        "@/services/active-timer-service"
      ) as { toggleTimerPause: jest.Mock };
      expect(activeTimerService.toggleTimerPause).toHaveBeenCalledTimes(4);
      expect(mockStopRemoteFeeding).toHaveBeenCalledTimes(1);
      expect(mockStopRemoteSleep).toHaveBeenCalledTimes(1);
      expect(mockStopRemotePumping).toHaveBeenCalledTimes(1);
      expect(mockStopRemoteTummyTime).toHaveBeenCalledTimes(1);
    });

    it("does not pass press events as remote timer stop times", () => {
      const startedAt = "2026-08-06T10:00:00.000Z";
      for (const activityType of ["feeding", "sleep", "pumping", "tummy_time"]) {
        mockRemoteLocks[activityType] = {
          startedAt,
          startedByName: "Other caregiver",
          timerData: { timerInstanceId: `timer-${activityType}`, isPaused: false },
        };
      }

      render(<HomeScreen />);

      const pressEvent = { nativeEvent: { timestamp: 1234 } };
      for (const activity of ["feeding", "sleep", "pumping", "tummyTime"]) {
        fireEvent(screen.getByTestId(`action-${activity}`), "press", pressEvent);
      }

      expect(mockStopRemoteFeeding).toHaveBeenCalledWith();
      expect(mockStopRemoteSleep).toHaveBeenCalledWith();
      expect(mockStopRemotePumping).toHaveBeenCalledWith();
      expect(mockStopRemoteTummyTime).toHaveBeenCalledWith();
    });

    it("removes stale pause anchors from remote pause and resume payloads", async () => {
      const startedAt = "2026-08-06T10:00:00.000Z";
      const activeTimerService = jest.requireMock(
        "@/services/active-timer-service"
      ) as { toggleTimerPause: jest.Mock };

      mockRemoteLocks.sleep = {
        startedAt,
        startedByName: "Other caregiver",
        timerData: {
          timerInstanceId: "timer-sleep",
          isPaused: true,
          pausedAt: "2026-08-06T10:10:00.000Z",
          effectiveStartTime: "stale-effective-start",
          totalPausedMs: 1000,
        },
      };
      const resumed = render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("pause-sleep"));

      await waitFor(() => expect(activeTimerService.toggleTimerPause).toHaveBeenCalledTimes(1));
      const resumePayload = activeTimerService.toggleTimerPause.mock.calls[0][3];
      expect(resumePayload).toEqual(expect.objectContaining({
        timerInstanceId: "timer-sleep",
        isPaused: false,
        effectiveStartTime: startedAt,
      }));
      expect(resumePayload).not.toHaveProperty("pausedAt");

      resumed.unmount();
      activeTimerService.toggleTimerPause.mockClear();
      mockRemoteLocks.sleep = {
        startedAt,
        startedByName: "Other caregiver",
        timerData: {
          timerInstanceId: "timer-sleep",
          isPaused: false,
          effectiveStartTime: "2026-08-06T10:15:00.000Z",
          totalPausedMs: 2000,
        },
      };
      render(<HomeScreen />);
      fireEvent.press(screen.getByTestId("pause-sleep"));

      await waitFor(() => expect(activeTimerService.toggleTimerPause).toHaveBeenCalledTimes(1));
      const pausePayload = activeTimerService.toggleTimerPause.mock.calls[0][3];
      expect(pausePayload).toEqual(expect.objectContaining({
        timerInstanceId: "timer-sleep",
        isPaused: true,
        totalPausedMs: 2000,
      }));
      expect(pausePayload).not.toHaveProperty("effectiveStartTime");
    });

    it("passes remote timers' real start and pause instant to every dashboard surface", () => {
      const startedAt = "2026-08-06T10:00:00.000Z";
      const pausedAt = "2026-08-06T10:30:00.000Z";
      for (const activityType of ["feeding", "sleep", "pumping", "tummy_time"]) {
        mockRemoteLocks[activityType] = {
          startedAt,
          startedByName: "Other caregiver",
          timerData: { isPaused: true, pausedAt },
        };
      }

      render(<HomeScreen />);

      for (const activity of ["feeding", "sleep", "pumping", "tummyTime"]) {
        expect(screen.getByTestId(`timer-start-${activity}`).props.children).toBe(
          String(new Date(startedAt).getTime())
        );
        expect(screen.getByTestId(`timer-paused-${activity}`).props.children).toBe(
          String(new Date(pausedAt).getTime())
        );
      }
    });

    it("uses only the remote timer timeline when a local timer coexists with another caregiver's lock", () => {
      const localStartedAt = new Date("2026-08-06T10:20:00.000Z");
      const remoteStartedAt = "2026-08-06T10:00:00.000Z";
      const remotePausedAt = "2026-08-06T10:05:00.000Z";

      for (const activityType of ["feeding", "sleep", "pumping", "tummy_time"]) {
        mockRemoteLocks[activityType] = {
          startedAt: remoteStartedAt,
          startedByName: "Other caregiver",
          timerData: { isPaused: true, pausedAt: remotePausedAt },
        };
      }

      mockUseFeeding.mockReturnValue({
        ...mockUseFeeding(),
        activeTimer: { isRunning: true, startTime: localStartedAt, side: "left" },
      });
      mockUseSleep.mockReturnValue({
        ...mockUseSleep(),
        activeTimer: { isRunning: true, startTime: localStartedAt },
      });
      mockUsePumping.mockReturnValue({
        ...mockUsePumping(),
        activeTimer: { isRunning: true, startTime: localStartedAt, side: "both" },
      });
      mockUseTummyTime.mockReturnValue({
        ...mockUseTummyTime(),
        activeTimer: { isRunning: true, startTime: localStartedAt },
      });

      render(<HomeScreen />);

      for (const activity of ["feeding", "sleep", "pumping", "tummyTime"]) {
        expect(screen.getByTestId(`timer-start-${activity}`).props.children).toBe(
          String(new Date(remoteStartedAt).getTime())
        );
        expect(screen.getByTestId(`timer-paused-${activity}`).props.children).toBe(
          String(new Date(remotePausedAt).getTime())
        );
      }
    });

    describe("next feed countdown", () => {
      // The screen's clock is mocked at 0, so feeds are placed relative to it.
      const withLastFeedMinutesAgo = (minutes: number) => {
        mockUseFeeding.mockReturnValue({
          ...mockUseFeeding(),
          getLastFeeding: () => ({ id: "f1", type: "bottle", startedAt: new Date(-minutes * 60_000).toISOString() }),
        });
      };

      it("shows nothing new while feeding reminders are off", () => {
        withLastFeedMinutesAgo(60);
        render(<HomeScreen />);
        expect(screen.queryByTestId("secondary-feeding")).toBeNull();
      });

      it("counts down to the next feed when feeding reminders are on", () => {
        mockFeedingReminders = { enabled: true, intervalHours: 3 };
        withLastFeedMinutesAgo(45);
        render(<HomeScreen />);
        expect(screen.getByTestId("secondary-feeding").props.children).toBe("Next feed in 2h 15m");
      });

      it("says a feed is due once the interval has passed", () => {
        mockFeedingReminders = { enabled: true, intervalHours: 2 };
        withLastFeedMinutesAgo(150);
        render(<HomeScreen />);
        expect(screen.getByTestId("secondary-feeding").props.children).toBe("Feeding time!");
      });

      it("hides the countdown while a feed is running", () => {
        mockFeedingReminders = { enabled: true, intervalHours: 3 };
        withLastFeedMinutesAgo(45);
        mockUseFeeding.mockReturnValue({
          ...mockUseFeeding(),
          activeTimer: { isRunning: true, startTime: new Date(), side: "left" },
        });
        render(<HomeScreen />);
        expect(screen.queryByTestId("secondary-feeding")).toBeNull();
      });
    });

    it("shows active state for feeding when timer running", () => {
      mockUseFeeding.mockReturnValue({
        feedings: [],
        activeTimer: { isRunning: true, startTime: new Date(), side: "left" },
        getLastFeeding: () => null,
        suggestedSide: "left",
        refreshFeedings: jest.fn(),
        stopBreastfeeding: jest.fn(),
        pauseBreastfeeding: jest.fn(),
        resumeBreastfeeding: jest.fn(),
      });
      render(<HomeScreen />);
      expect(screen.getByTestId("active-feeding")).toBeTruthy();
    });

    it("shows feeding stop progress from the provider", () => {
      mockUseFeeding.mockReturnValue({
        feedings: [],
        activeTimer: { isRunning: true, startTime: new Date(), side: "left" },
        isStopping: true,
        getLastFeeding: () => null,
        suggestedSide: "left",
        refreshFeedings: jest.fn(),
        stopBreastfeeding: jest.fn(),
        pauseBreastfeeding: jest.fn(),
        resumeBreastfeeding: jest.fn(),
      });

      render(<HomeScreen />);

      expect(screen.getByTestId("stopping-feeding")).toBeTruthy();
    });

    it("shows sleep stop progress from the provider", () => {
      mockUseSleep.mockReturnValue({
        sleeps: [],
        activeTimer: { isRunning: true, startTime: new Date() },
        isStopping: true,
        getLastSleep: () => null,
        getTodaysTotalSleepMinutes: () => 0,
        dailyGoalMinutes: 840,
        getDailyProgress: () => 0,
        refreshSleeps: jest.fn(),
        stopSleep: jest.fn(),
        pauseSleep: jest.fn(),
        resumeSleep: jest.fn(),
        wakeWindowConfig: null,
        getCurrentNapSlot: () => null,
      });

      render(<HomeScreen />);

      expect(screen.getByTestId("stopping-sleep")).toBeTruthy();
    });

    it("shows pumping stop progress only after volume confirmation starts completion", () => {
      const pumpingContext = {
        pumpings: [],
        activeTimer: { isRunning: true, startTime: new Date(), side: "both" },
        isStopping: false,
        getLastPumping: () => null,
        getTodaysTotalVolume: () => 0,
        getLastSide: () => null,
        refreshPumpings: jest.fn(),
        pausePumping: jest.fn(),
        resumePumping: jest.fn(),
      };
      mockUsePumping.mockReturnValue(pumpingContext);
      const { rerender } = render(<HomeScreen />);

      expect(screen.queryByTestId("stopping-pumping")).toBeNull();
      fireEvent.press(screen.getByTestId("action-pumping"));
      expect(mockPush).toHaveBeenCalledWith("/pumping?showVolumeInput=true");

      mockUsePumping.mockReturnValue({ ...pumpingContext, isStopping: true });
      rerender(<HomeScreen />);
      expect(screen.getByTestId("stopping-pumping")).toBeTruthy();
    });

    it("shows tummy-time stop progress from the provider", () => {
      mockUseTummyTime.mockReturnValue({
        tummyTimes: [],
        activeTimer: { isRunning: true, startTime: new Date() },
        isStopping: true,
        getDailyProgress: () => 0,
        getTodaysTotalSeconds: () => 0,
        getTodaysSessionCount: () => 0,
        dailyGoalSeconds: 1800,
        refreshTummyTimes: jest.fn(),
        stopTummyTime: jest.fn(),
        pauseTummyTime: jest.fn(),
        resumeTummyTime: jest.fn(),
      });

      render(<HomeScreen />);

      expect(screen.getByTestId("stopping-tummyTime")).toBeTruthy();
    });

    it("shows active state for sleep when timer running", () => {
      mockUseSleep.mockReturnValue({
        sleeps: [],
        activeTimer: { isRunning: true, startTime: new Date() },
        getLastSleep: () => null,
        getTodaysTotalSleepMinutes: () => 0,
        dailyGoalMinutes: 840,
        getDailyProgress: () => 0,
        refreshSleeps: jest.fn(),
        stopSleep: jest.fn(),
        pauseSleep: jest.fn(),
        resumeSleep: jest.fn(),
        wakeWindowConfig: null,
        getCurrentNapSlot: () => null,
        getCompletedNapsSinceNightSleep: () => 0,
      });
      render(<HomeScreen />);
      expect(screen.getByTestId("active-sleep")).toBeTruthy();
    });
  });

  describe("data display", () => {
    it("displays suggested side for breastfeeding", () => {
      const lastFeeding = {
        type: "breast",
        startedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        side: "left",
      };
      mockUseFeeding.mockReturnValue({
        feedings: [lastFeeding],
        activeTimer: null,
        getLastFeeding: () => lastFeeding,
        suggestedSide: "right",
        refreshFeedings: jest.fn(),
        stopBreastfeeding: jest.fn(),
        pauseBreastfeeding: jest.fn(),
        resumeBreastfeeding: jest.fn(),
      });
      render(<HomeScreen />);
      expect(screen.getByTestId("subtitle-feeding")).toBeTruthy();
    });

    it("displays sleep progress", () => {
      mockUseSleep.mockReturnValue({
        sleeps: [],
        activeTimer: null,
        getLastSleep: () => null,
        getTodaysTotalSleepMinutes: () => 420,
        dailyGoalMinutes: 840,
        getDailyProgress: () => 50,
        refreshSleeps: jest.fn(),
        stopSleep: jest.fn(),
        pauseSleep: jest.fn(),
        resumeSleep: jest.fn(),
        wakeWindowConfig: null,
        getCurrentNapSlot: () => null,
        getCompletedNapsSinceNightSleep: () => 0,
      });
      render(<HomeScreen />);
      expect(screen.getByTestId("progress-sleep")).toBeTruthy();
    });

    it("updates today's sleep as time passes, without a new sleep entry", () => {
      let minutes = 420;
      const sleepContext = {
        ...mockUseSleep(),
        getTodaysTotalSleepMinutes: () => minutes,
        getDailyProgress: () => Math.floor((minutes / 840) * 100),
      };
      mockUseSleep.mockReturnValue(sleepContext);
      const view = render(<HomeScreen />);
      expect(screen.getByTestId("time-since-sleep")).toHaveTextContent("7h / 14h");
      expect(screen.getByTestId("progress-sleep")).toHaveTextContent("50%");

      minutes = 0; // The day start passed.
      mockTimeTick += 60_000;
      view.rerender(<HomeScreen />);

      mockTimeTick = 0;

      expect(screen.getByTestId("progress-sleep")).toHaveTextContent("0%", { exact: true });
      expect(screen.getByTestId("time-since-sleep")).toHaveTextContent("0h / 14h");
    });

    it("displays tummy time progress", () => {
      mockUseTummyTime.mockReturnValue({
        tummyTimes: [],
        activeTimer: null,
        getDailyProgress: () => 75,
        getTodaysTotalSeconds: () => 1350,
        getTodaysSessionCount: () => 3,
        dailyGoalSeconds: 1800,
        refreshTummyTimes: jest.fn(),
        stopTummyTime: jest.fn(),
        pauseTummyTime: jest.fn(),
        resumeTummyTime: jest.fn(),
      });
      render(<HomeScreen />);
      expect(screen.getByTestId("progress-tummyTime")).toBeTruthy();
    });
  });
});
