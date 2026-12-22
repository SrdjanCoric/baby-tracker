import { createFeedingTimerAdapter } from "@/services/timer-adapters/feeding-timer-adapter";
import { createPumpingTimerAdapter } from "@/services/timer-adapters/pumping-timer-adapter";
import { createTummyTimeTimerAdapter } from "@/services/timer-adapters/tummy-time-timer-adapter";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { SectionList } from "react-native";
import TimelineScreen from "./timeline";

let mockFeedings: Array<Record<string, unknown>> = [];
let mockPumpings: Array<Record<string, unknown>> = [];
let mockTummyTimes: Array<Record<string, unknown>> = [];
const mockRouterPush = jest.fn();
const mockRangeLoaders = {
  feeding: jest.fn(async () => {}),
  sleep: jest.fn(async () => {}),
  diaper: jest.fn(async () => {}),
  pumping: jest.fn(async () => {}),
  growth: jest.fn(async () => {}),
  tummyTime: jest.fn(async () => {}),
  health: jest.fn(async () => {}),
};

jest.mock("@/services/live-activity-service", () => ({}));
jest.mock("@/services/active-timer-service", () => ({}));
jest.mock("@/services/timer-conflict-notice", () => ({}));
jest.mock("@/services/timer-completion-service", () => ({}));
jest.mock("@/services/timer-lock-reconciliation", () => ({}));
jest.mock("@/services/timer-stop-coordinator", () => ({}));

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockRouterPush }),
}));

jest.mock("react-native/Libraries/Interaction/InteractionManager", () => {
  const manager = {
    runAfterInteractions: (callback: () => void) => {
      callback();
      return { cancel: jest.fn() };
    },
  };
  return { __esModule: true, default: manager, ...manager };
});

jest.mock("nativewind", () => ({
  useColorScheme: () => ({ colorScheme: "light" }),
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("@/components", () => ({
  TimelineItem: ({
    title,
    subtitle,
    details,
    onPress,
  }: {
    title: string;
    subtitle?: string;
    details?: string;
    onPress: () => void;
  }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable testID="timeline-item" onPress={onPress}>
        <Text>{title}</Text>
        <Text>{details}</Text>
        <Text testID="timeline-item-subtitle">{subtitle}</Text>
      </Pressable>
    );
  },
  TimelineDayHeader: () => null,
  EmptyState: () => {
    const { Text } = require("react-native");
    return <Text testID="empty-timeline">Empty</Text>;
  },
  LoadingState: () => {
    const { Text } = require("react-native");
    return <Text testID="startup-loading">Loading</Text>;
  },
}));

const mockSummaryCardProps: Record<string, any>[] = [];

jest.mock("@/components/timeline", () => ({
  ActivityFilterTabs: () => null,
  // Stands in for the card, but summarizes through the real production path so the screen's
  // own wiring — the data it collects and the boundary it passes — is what gets asserted.
  DailySummaryCard: (props: any) => {
    const { Pressable, Text, View } = require("react-native");
    const { calculateDailySummary } = require("@/utils/timeline");
    mockSummaryCardProps.push(props);
    const summary = calculateDailySummary(
      props.selectedDate,
      props.allData,
      props.dayStartHour,
      props.dayEndHour
    );
    return (
      <View>
        <Pressable
          testID="jump-to-old-date"
          onPress={() => props.onDateChange(new Date(2025, 5, 15, 0, 0, 0, 0))}
        >
          <Text>Jump</Text>
        </Pressable>
        <Text testID="summary-sleep-minutes">{String(summary.sleepMinutes)}</Text>
        <Text testID="summary-nap-count">{String(summary.napCount)}</Text>
        <Text testID="summary-night-count">{String(summary.nightSleepCount)}</Text>
      </View>
    );
  },
}));

const emptySleepState = () => ({
  sleeps: [] as Array<Record<string, unknown>>,
  wakeWindowConfig: null as Record<string, unknown> | null,
  activeTimer: null as Record<string, unknown> | null,
  babyBinding: { babyId: "baby-1", status: "bound" } as Record<string, unknown>,
});
let mockSleepState = emptySleepState();
let mockDiapers: Record<string, unknown>[] = [];

let mockRangeStatus: "unverified" | "loading" | "loaded" | "error" = "unverified";
// The binding every activity provider reports, so a test can show data still loading
// for the selected baby.
let mockProviderBinding: Record<string, unknown> = { babyId: "baby-1", status: "ready" };
const mockGetRangeStatus = () => mockRangeStatus;

jest.mock("@/contexts", () => ({
  useFeeding: () => ({
    feedings: mockFeedings,
    isLoading: false,
    refreshFeedings: jest.fn(async () => {}),
    loadFeedingRange: mockRangeLoaders.feeding,
    getFeedingRangeStatus: mockGetRangeStatus,
    babyBinding: mockProviderBinding,
  }),
  useSleep: () => ({
    sleeps: mockSleepState.sleeps,
    isLoading: false,
    refreshSleeps: jest.fn(async () => {}),
    wakeWindowConfig: mockSleepState.wakeWindowConfig,
    activeTimer: mockSleepState.activeTimer,
    babyBinding: mockSleepState.babyBinding,
    loadSleepRange: mockRangeLoaders.sleep,
    getSleepRangeStatus: mockGetRangeStatus,
  }),
  useDiaper: () => ({
    diapers: mockDiapers,
    isLoading: false,
    refreshDiapers: jest.fn(async () => {}),
    loadDiaperRange: mockRangeLoaders.diaper,
    getDiaperRangeStatus: mockGetRangeStatus,
    babyBinding: mockProviderBinding,
  }),
  usePumping: () => ({
    pumpings: mockPumpings,
    isLoading: false,
    refreshPumpings: jest.fn(async () => {}),
    loadPumpingRange: mockRangeLoaders.pumping,
    getPumpingRangeStatus: mockGetRangeStatus,
    babyBinding: mockProviderBinding,
  }),
  useGrowth: () => ({
    measurements: [],
    isLoading: false,
    refreshMeasurements: jest.fn(async () => {}),
    loadGrowthRange: mockRangeLoaders.growth,
    getGrowthRangeStatus: mockGetRangeStatus,
  }),
  useTummyTime: () => ({
    tummyTimes: mockTummyTimes,
    isLoading: false,
    refreshTummyTimes: jest.fn(async () => {}),
    loadTummyTimeRange: mockRangeLoaders.tummyTime,
    getTummyTimeRangeStatus: mockGetRangeStatus,
    babyBinding: mockProviderBinding,
  }),
  useHealth: () => ({
    healthEntries: [],
    isLoading: false,
    refreshHealth: jest.fn(async () => {}),
    loadHealthRange: mockRangeLoaders.health,
    getHealthRangeStatus: mockGetRangeStatus,
  }),
  useUnits: () => ({
    temperatureUnit: "celsius",
    weightUnit: "kg",
    heightUnit: "cm",
    volumeUnit: "ml",
  }),
  useHousehold: () => ({ members: [] }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
  useBaby: () => ({
    selectedBaby: { id: "baby-1", birthDate: "2025-01-01" },
  }),
}));

describe("Timeline historical ranges", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRangeStatus = "unverified";
    mockFeedings = [];
    mockPumpings = [];
    mockTummyTimes = [];
    mockSleepState = emptySleepState();
    mockProviderBinding = { babyId: "baby-1", status: "ready" };
    mockSummaryCardProps.length = 0;
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-01-20T12:00:00.000Z"));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("requests the complete visible UTC interval from every activity context", async () => {
    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    await waitFor(() => {
      expect(mockRangeLoaders.feeding).toHaveBeenCalledTimes(1);
    });

    const requestedRange = mockRangeLoaders.feeding.mock.calls[0][0];
    expect(requestedRange.start).toBe(new Date(2026, 0, 6, 0, 0, 0, 0).toISOString());
    expect(requestedRange.end).toBe(new Date(2026, 0, 21, 0, 0, 0, 0).toISOString());
    for (const load of Object.values(mockRangeLoaders)) {
      expect(load).toHaveBeenCalledWith(requestedRange);
    }
  });

  it("requests a new UTC interval after the caregiver selects an older date", async () => {
    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    await waitFor(() => {
      expect(mockRangeLoaders.feeding).toHaveBeenCalledTimes(1);
    });
    fireEvent.press(screen.getByTestId("jump-to-old-date"));

    await waitFor(() => {
      expect(mockRangeLoaders.feeding).toHaveBeenCalledTimes(2);
    });
    const requestedRange = mockRangeLoaders.feeding.mock.calls[1][0];
    expect(requestedRange.start).toBe(new Date(2025, 5, 1, 0, 0, 0, 0).toISOString());
    expect(requestedRange.end).toBe(new Date(2025, 5, 16, 0, 0, 0, 0).toISOString());
  });

  it("stops asking for older history at the baby's earliest possible entries when the list is short", async () => {
    // One entry fits on screen, so the end of the list stays in view after every load.
    mockRangeStatus = "loaded";
    mockFeedings = [{
      id: "only-feeding",
      babyId: "baby-1",
      type: "bottle",
      startedAt: new Date(2026, 0, 20, 8).toISOString(),
      createdAt: new Date(2026, 0, 20, 8).toISOString(),
      updatedAt: new Date(2026, 0, 20, 8).toISOString(),
    }];

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();
    await waitFor(() => expect(screen.getByTestId("timeline-item")).toBeTruthy());

    // The user keeps scrolling, so empty windows never stop the search on their own.
    const list = screen.UNSAFE_getByType(SectionList);
    for (let i = 0; i < 80; i++) {
      act(() => {
        list.props.onScrollBeginDrag?.();
        list.props.onEndReached?.({ distanceFromEnd: 0 });
      });
    }

    // Born 2025-01-01: history is read back to 90 days before birth, then no further.
    const earliest = new Date(2024, 9, 3).getTime();
    const starts = mockRangeLoaders.feeding.mock.calls.map(
      ([range]: [{ start: string }]) => new Date(range.start).getTime()
    );
    const oldestStart = Math.min(...starts);
    expect(oldestStart).toBeLessThanOrEqual(earliest);
    expect(oldestStart).toBeGreaterThan(earliest - 15 * 24 * 60 * 60 * 1000);
  });

  it("stops asking for older history after four empty windows in a row until the user scrolls", async () => {
    mockRangeStatus = "loaded";
    mockFeedings = [{
      id: "only-feeding",
      babyId: "baby-1",
      type: "bottle",
      startedAt: new Date(2026, 0, 20, 8).toISOString(),
      createdAt: new Date(2026, 0, 20, 8).toISOString(),
      updatedAt: new Date(2026, 0, 20, 8).toISOString(),
    }];

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();
    await waitFor(() => expect(screen.getByTestId("timeline-item")).toBeTruthy());

    const list = screen.UNSAFE_getByType(SectionList);
    const distinctStarts = () =>
      new Set(mockRangeLoaders.feeding.mock.calls.map(([range]: [{ start: string }]) => range.start)).size;
    for (let i = 0; i < 20; i++) {
      act(() => {
        list.props.onEndReached?.({ distanceFromEnd: 0 });
      });
    }
    // The first window plus four older ones, then nothing more without a scroll.
    expect(distinctStarts()).toBe(5);

    act(() => {
      list.props.onScrollBeginDrag?.();
      list.props.onEndReached?.({ distanceFromEnd: 0 });
    });
    expect(distinctStarts()).toBe(6);
  });

  it("does not widen the history window while the selected baby's data is still loading", async () => {
    mockRangeStatus = "loaded";
    mockProviderBinding = { babyId: "baby-2", status: "ready" };
    // Entries from before the window, as the previous baby's list looks right after a switch.
    mockFeedings = [{
      id: "older-feeding",
      babyId: "baby-2",
      type: "bottle",
      startedAt: new Date(2025, 8, 1, 8).toISOString(),
      createdAt: new Date(2025, 8, 1, 8).toISOString(),
      updatedAt: new Date(2025, 8, 1, 8).toISOString(),
    }];

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();
    await waitFor(() => expect(mockRangeLoaders.feeding).toHaveBeenCalled());
    act(() => {
      jest.runOnlyPendingTimers();
    });

    const starts = new Set(
      mockRangeLoaders.feeding.mock.calls.map(([range]: [{ start: string }]) => range.start)
    );
    expect([...starts]).toEqual([new Date(2026, 0, 6, 0, 0, 0, 0).toISOString()]);
  });

  it("shows range progress instead of an empty day until an uncached interval is verified", async () => {
    mockRangeStatus = "loading";

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    await waitFor(() => {
      expect(screen.getByTestId("timeline-range-loading")).toBeTruthy();
    });
    expect(screen.queryByTestId("empty-timeline")).toBeNull();
  });

  it("keeps cached entries visible while their interval is being verified", async () => {
    mockRangeStatus = "loading";
    mockFeedings = [{
      id: "cached-feeding",
      notes: "Good latch",
      babyId: "baby-1",
      type: "bottle",
      startedAt: new Date(2026, 0, 20, 8).toISOString(),
      createdAt: new Date(2026, 0, 20, 8).toISOString(),
      updatedAt: new Date(2026, 0, 20, 8).toISOString(),
    }];

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    await waitFor(() => {
      expect(screen.getByText("Good latch")).toBeTruthy();
      expect(screen.getByTestId("timeline-item")).toBeTruthy();
      expect(screen.getByTestId("timeline-range-loading")).toBeTruthy();
    });
  });

  it("projects duplicate provider entries and routes both presentations to one feeding id", async () => {
    const duplicate = {
      id: "same-feeding-id",
      babyId: "baby-1",
      type: "breast",
      side: "left",
      startedAt: new Date(2026, 0, 20, 8).toISOString(),
      createdAt: new Date(2026, 0, 20, 8).toISOString(),
      updatedAt: new Date(2026, 0, 20, 8).toISOString(),
    };
    mockFeedings = [duplicate, { ...duplicate }];

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    const items = await screen.findAllByTestId("timeline-item");
    expect(items).toHaveLength(2);
    fireEvent.press(items[0]);
    fireEvent.press(items[1]);
    expect(mockRouterPush).toHaveBeenNthCalledWith(1, "/edit/feeding?id=same-feeding-id");
    expect(mockRouterPush).toHaveBeenNthCalledWith(2, "/edit/feeding?id=same-feeding-id");
  });

  it("offers a retry when the visible interval cannot be read", async () => {
    mockRangeStatus = "error";

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    await waitFor(() => {
      expect(screen.getByTestId("timeline-range-error")).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText("common.retry"));

    await waitFor(() => {
      expect(mockRangeLoaders.feeding).toHaveBeenCalledTimes(2);
    });
  });
});

describe("Timeline daily summary wiring", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRangeStatus = "loaded";
    mockFeedings = [];
    mockPumpings = [];
    mockTummyTimes = [];
    mockSleepState = emptySleepState();
    mockSummaryCardProps.length = 0;
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 0, 20, 12, 0, 0));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function lastSummaryProps() {
    return mockSummaryCardProps[mockSummaryCardProps.length - 1];
  }

  it("passes the configured day and night boundary to the summary card", async () => {
    mockSleepState.wakeWindowConfig = { dayStartHour: 7, dayEndHour: 20 };

    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    await waitFor(() => {
      expect(lastSummaryProps()).toBeTruthy();
    });
    expect(lastSummaryProps().dayStartHour).toBe(7);
    expect(lastSummaryProps().dayEndHour).toBe(20);
  });

  it("falls back to the default boundary when no wake window config is loaded", async () => {
    render(<TimelineScreen />);
    jest.runOnlyPendingTimers();

    await waitFor(() => {
      expect(lastSummaryProps()).toBeTruthy();
    });
    expect(lastSummaryProps().dayStartHour).toBe(6);
    expect(lastSummaryProps().dayEndHour).toBe(19);
  });

  it("summarizes a resumed running sleep with its counted pause", async () => {
    mockSleepState.activeTimer = {
      isRunning: true,
      startTime: new Date(2026, 0, 20, 11, 0, 0),
      totalPausedMs: 600_000,
    };

    render(<TimelineScreen />);

    expect(screen.getByTestId("summary-sleep-minutes").props.children).toBe("60");
    expect(screen.getByTestId("summary-nap-count").props.children).toBe("1");
  });

  it("holds the running total steady while the sleep is paused", async () => {
    mockSleepState.activeTimer = {
      isRunning: true,
      startTime: new Date(2026, 0, 20, 11, 0, 0),
      totalPausedMs: 0,
      isPaused: true,
      pausedAt: new Date(2026, 0, 20, 11, 50, 0),
    };

    const first = render(<TimelineScreen />);
    expect(screen.getByTestId("summary-sleep-minutes").props.children).toBe("50");
    first.unmount();

    jest.setSystemTime(new Date(2026, 0, 20, 12, 30, 0));
    render(<TimelineScreen />);

    expect(screen.getByTestId("summary-sleep-minutes").props.children).toBe("50");
  });

  it("shows the same completed resumed-pause duration in the summary and row", () => {
    mockSleepState.sleeps = [
      {
        id: "resumed-pause-sleep",
        babyId: "baby-1",
        type: "nap",
        startedAt: new Date(2026, 0, 20, 11, 0, 0).toISOString(),
        endedAt: new Date(2026, 0, 20, 11, 10, 0).toISOString(),
        durationSeconds: 600,
        createdAt: new Date(2026, 0, 20, 11, 0, 0).toISOString(),
        updatedAt: new Date(2026, 0, 20, 11, 10, 0).toISOString(),
      },
    ];

    render(<TimelineScreen />);

    expect(screen.getByTestId("summary-sleep-minutes").props.children).toBe("10");
    expect(screen.getByTestId("timeline-item-subtitle").props.children).toBe("10m");
  });

  it("labels a stored sleep without an end as ongoing", () => {
    mockSleepState.sleeps = [
      {
        id: "remote-running-sleep",
        babyId: "baby-1",
        type: "nap",
        startedAt: new Date(2026, 0, 20, 11, 0, 0).toISOString(),
        createdAt: new Date(2026, 0, 20, 11, 0, 0).toISOString(),
        updatedAt: new Date(2026, 0, 20, 11, 0, 0).toISOString(),
      },
    ];

    render(<TimelineScreen />);

    expect(screen.getByTestId("timeline-item-subtitle").props.children).toBe(
      "sleep.ongoing"
    );
  });

  it("labels the local running timer as ongoing even though it carries an end", () => {
    mockSleepState.activeTimer = {
      isRunning: true,
      startTime: new Date(2026, 0, 20, 11, 0, 0),
      totalPausedMs: 0,
    };

    render(<TimelineScreen />);

    expect(screen.getByTestId("timeline-item-subtitle").props.children).toContain(
      "sleep.ongoing"
    );
  });

  it("builds a feeding timeline row from the adapter's pause-excluded record", () => {
    const start = new Date(2026, 0, 20, 8, 0, 0);
    const end = new Date(2026, 0, 20, 8, 30, 0);
    const adapter = createFeedingTimerAdapter({ babyId: "baby-1", dispatchRestoreTimer: jest.fn() });
    const input = adapter.buildRecord(start, end, { isPaused: false, totalPausedMs: 600_000, side: "left", leftAccumulatedSeconds: 300, rightAccumulatedSeconds: 0, currentSideStartedAt: new Date(start.getTime() + 900_000).toISOString(), });
    mockFeedings = [{ ...input, id: "paused-record", startedAt: start.toISOString(),
      endedAt: end.toISOString(), createdAt: end.toISOString(), updatedAt: end.toISOString() }];
    render(<TimelineScreen />);
    const subtitle = screen.getByTestId("timeline-item-subtitle").props.children;
    expect(subtitle).toContain("20m");
    expect(subtitle).not.toContain("30m");
  });

  it("shows a stool colour on dirty and mixed diapers only", () => {
    const stamp = new Date().toISOString();
    mockDiapers = ["wet", "dry", "dirty", "mixed"].map((type) => ({
      id: type, babyId: "baby-1", type, stoolColor: "green", changedAt: stamp, createdAt: stamp, updatedAt: stamp,
    }));
    try {
      render(<TimelineScreen />);
      expect(
        screen.getAllByTestId("timeline-item-subtitle").map((item) => item.props.children).sort()
      ).toEqual([
        "diaper.dirty · stoolColors.green", "diaper.dry", "diaper.mixed · stoolColors.green", "diaper.wet",
      ]);
    } finally {
      mockDiapers = [];
    }
  });

  it("shows the amount and side of an untimed pumping entry", () => {
    const startedAt = new Date(2026, 0, 20, 8).toISOString();
    mockPumpings = [{ id: "amount-only", startedAt, side: "both", volumeMl: 90 }];
    render(<TimelineScreen />);
    expect(screen.getByTestId("timeline-item-subtitle").props.children).toBe("feeding.both · 90 ml");
  });

  it("builds a pumping timeline row from the adapter's pause-excluded record", () => {
    const start = new Date(2026, 0, 20, 8, 0, 0);
    const end = new Date(2026, 0, 20, 8, 30, 0);
    const adapter = createPumpingTimerAdapter({ babyId: "baby-1", dispatchRestoreTimer: jest.fn() });
    const input = adapter.buildRecord(start, end, { isPaused: false, totalPausedMs: 600_000, side: "left", });
    mockPumpings = [{ ...input, id: "paused-record", startedAt: start.toISOString(),
      endedAt: end.toISOString(), createdAt: end.toISOString(), updatedAt: end.toISOString() }];
    render(<TimelineScreen />);
    const subtitle = screen.getByTestId("timeline-item-subtitle").props.children;
    expect(subtitle).toContain("20m");
    expect(subtitle).not.toContain("30m");
  });

  it("builds a tummy-time timeline row from the adapter's pause-excluded record", () => {
    const start = new Date(2026, 0, 20, 8, 0, 0);
    const end = new Date(2026, 0, 20, 8, 30, 0);
    const adapter = createTummyTimeTimerAdapter({ babyId: "baby-1", dispatchRestoreTimer: jest.fn() });
    const input = adapter.buildRecord(start, end, { isPaused: false, totalPausedMs: 600_000,  });
    mockTummyTimes = [{ ...input, id: "paused-record", startedAt: start.toISOString(),
      endedAt: end.toISOString(), createdAt: end.toISOString(), updatedAt: end.toISOString() }];
    render(<TimelineScreen />);
    const subtitle = screen.getByTestId("timeline-item-subtitle").props.children;
    expect(subtitle).toContain("20m");
    expect(subtitle).not.toContain("30m");
  });

  it("keeps a legacy feeding row on its stored duration instead of its longer interval", () => {
    mockFeedings = [
      {
        id: "legacy-paused-feeding",
        babyId: "baby-1",
        type: "breast",
        side: "left",
        startedAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
        endedAt: new Date(2026, 0, 20, 10, 0, 0).toISOString(),
        durationSeconds: 1800,
        createdAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
        updatedAt: new Date(2026, 0, 20, 10, 0, 0).toISOString(),
      },
    ];

    render(<TimelineScreen />);

    expect(screen.getByTestId("timeline-item-subtitle").props.children).toContain(
      "30m"
    );
    expect(screen.getByTestId("timeline-item-subtitle").props.children).not.toContain(
      "2h"
    );
  });

  it.each([
    { left: 720, right: 480, subtitle: ["L: 12m, R: 8m", "100"], absent: ["feeding.both"] },
    { left: 1200, right: 1200, subtitle: ["L: 20m, R: 20m", "100"], absent: ["feeding.both"] },
    { left: 1200, right: undefined, subtitle: ["feeding.both", "100", "20m"], absent: ["L:"] },
    { left: undefined, right: undefined, subtitle: ["feeding.both", "100", "20m"], absent: ["L:", "R:"] },
  ])("shows a pumping row's side split only when both sides have time: $left / $right", ({ left, right, subtitle, absent }) => {
    mockPumpings = [{
      id: "pumping-sides",
      babyId: "baby-1",
      side: "both",
      startedAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
      endedAt: new Date(2026, 0, 20, 8, 20, 0).toISOString(),
      durationSeconds: 1200,
      volumeMl: 100,
      leftDurationSeconds: left,
      rightDurationSeconds: right,
      createdAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
      updatedAt: new Date(2026, 0, 20, 8, 20, 0).toISOString(),
    }];
    render(<TimelineScreen />);
    const text = screen.getByTestId("timeline-item-subtitle").props.children;
    for (const part of subtitle) expect(text).toContain(part);
    for (const part of absent) expect(text).not.toContain(part);
    expect(text).toMatch(/· 20m$/);
  });

  it("keeps a legacy pumping row on its stored duration instead of its longer interval", () => {
    mockPumpings = [{
      id: "legacy-paused-pumping",
      babyId: "baby-1",
      side: "left",
      startedAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
      endedAt: new Date(2026, 0, 20, 9, 0, 0).toISOString(),
      durationSeconds: 600,
      createdAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
      updatedAt: new Date(2026, 0, 20, 9, 0, 0).toISOString(),
    }];
    render(<TimelineScreen />);
    expect(screen.getByTestId("timeline-item-subtitle").props.children).toContain("10m");
    expect(screen.getByTestId("timeline-item-subtitle").props.children).not.toContain("1h");
  });

  it("keeps a legacy tummy-time row on its stored duration instead of its longer interval", () => {
    mockTummyTimes = [{
      id: "legacy-paused-tummy-time",
      babyId: "baby-1",
      startedAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
      endedAt: new Date(2026, 0, 20, 9, 0, 0).toISOString(),
      durationSeconds: 600,
      createdAt: new Date(2026, 0, 20, 8, 0, 0).toISOString(),
      updatedAt: new Date(2026, 0, 20, 9, 0, 0).toISOString(),
    }];
    render(<TimelineScreen />);
    expect(screen.getByTestId("timeline-item-subtitle").props.children).toBe("10m");
    expect(screen.getByTestId("timeline-item-subtitle").props.children).not.toBe("1h");
  });

  it("adds a running sleep to the completed sleeps already logged that day", async () => {
    mockSleepState.sleeps = [
      {
        id: "completed-1",
        babyId: "baby-1",
        type: "nap",
        startedAt: new Date(2026, 0, 20, 9, 0, 0).toISOString(),
        endedAt: new Date(2026, 0, 20, 10, 0, 0).toISOString(),
        durationSeconds: 3600,
        createdAt: new Date(2026, 0, 20, 9, 0, 0).toISOString(),
        updatedAt: new Date(2026, 0, 20, 10, 0, 0).toISOString(),
      },
    ];
    mockSleepState.activeTimer = {
      isRunning: true,
      startTime: new Date(2026, 0, 20, 11, 0, 0),
      totalPausedMs: 0,
    };

    render(<TimelineScreen />);

    expect(screen.getByTestId("summary-sleep-minutes").props.children).toBe("120");
    expect(screen.getByTestId("summary-nap-count").props.children).toBe("2");
  });

  it("omits a running sleep that belongs to another baby", async () => {
    mockSleepState.activeTimer = {
      isRunning: true,
      startTime: new Date(2026, 0, 20, 11, 0, 0),
      totalPausedMs: 0,
    };
    mockSleepState.babyBinding = { babyId: "baby-2", status: "bound" };

    render(<TimelineScreen />);

    expect(screen.getByTestId("summary-sleep-minutes").props.children).toBe("0");
    expect(lastSummaryProps().allData.sleeps).toHaveLength(0);
  });
});
