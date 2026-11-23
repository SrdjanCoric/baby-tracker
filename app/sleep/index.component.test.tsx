import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { TimerNoteStorage } from "@/services/timer-note-storage";
import { Alert, Platform } from "react-native";

const mockConfirmMorningSleep = jest.fn().mockResolvedValue(undefined);
const mockStartSleep = jest.fn().mockResolvedValue({ success: true });
const mockStopSleep = jest.fn().mockResolvedValue(undefined);
const mockEditSleepStartTime = jest.fn().mockResolvedValue(undefined);
const mockDiscardSleep = jest.fn().mockResolvedValue(true);
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = false;
let mockTimeFormat: "12h" | "24h" = "12h";
let mockLockStartedBy: string | null = "user-1";
let mockSleeps: Array<{ endedAt?: string }> = [];
let mockAuthUser: { id: string; displayName: string } | null = {
  id: "user-1",
  displayName: "Alice",
};

jest.mock("expo-router", () => ({
  useRouter: () => ({
    back: mockBack,
    canGoBack: () => mockCanGoBack,
    push: jest.fn(),
    replace: mockReplace,
    setParams: jest.fn(),
  }),
  useLocalSearchParams: () => ({}),
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => ({
      "sleep.title": "Sleep",
      "sleep.sleeping": "Sleeping",
      "sleep.timerRunning": "Timer running",
      "sleep.wakeUp": "Wake up",
      "sleep.goalSettings": "Sleep settings",
      "sleep.startedEarlier": "Started earlier",
      "sleep.startTime": "Start time",
      "sleep.startSleep": "Start sleep",
      "sleep.logPastSleep": "Log past sleep",
      "sleep.autoDetectHint": "Timer hint",
      "sleep.morningConfirmationQuestion": "Was this the first nap or back to sleep?",
      "common.close": "Close",
      "common.reset": "Reset",
      "common.done": "Done",
      "sleep.firstNap": "First nap",
      "sleep.backToSleep": "Back to sleep",
      "sleep.morningConfirmationAccessibility": "Classify morning sleep",
      "common.timer": "Timer",
      "common.someone": "Someone",
    }[key] ?? key),
  }),
}));

const runningTimer = {
  isRunning: true,
  isPaused: false,
  lockState: "owned",
  startTime: new Date("2026-07-25T08:30:00.000Z"),
  timerInstanceId: "timer-1",
  activityId: "sleep-1",
  sleepType: "night",
  totalPausedMs: 0,
  morningClassification: "unresolved",
  morningClassificationVersion: 1,
};
type MockSleepTimer = typeof runningTimer & { pausedAt?: Date };
let mockActiveTimer: MockSleepTimer | null = runningTimer;
const mockCheckAndSendAlert = jest.fn();

jest.mock("@/contexts", () => ({
  useSleep: () => ({
    activeTimer: mockActiveTimer,
    sleeps: mockSleeps,
    startSleep: mockStartSleep,
    editSleepStartTime: mockEditSleepStartTime,
    stopSleep: mockStopSleep,
    discardSleep: mockDiscardSleep,
    pauseSleep: jest.fn(),
    resumeSleep: jest.fn(),
    dailyGoalMinutes: 840,
    currentAgeGroup: null,
    showMilestoneSuggestion: false,
    suggestedGoalMinutes: null,
    acceptMilestoneSuggestion: jest.fn(),
    dismissMilestoneSuggestion: jest.fn(),
    wakeWindowConfig: { dayStartHour: 9, dayEndHour: 19, napContinuationMinutes: 25 },
    pendingMorningConfirmations: [],
    confirmMorningSleep: mockConfirmMorningSleep,
  }),
  useAuth: () => ({
    session: mockAuthUser ? { access_token: "token" } : null,
    user: mockAuthUser,
  }),
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useTimeFormat: () => ({ timeFormat: mockTimeFormat }),
  useActiveTimers: () => ({
    getLockForActivity: () =>
      mockLockStartedBy
        ? {
            startedBy: mockLockStartedBy,
            startedByName: mockLockStartedBy === "user-1" ? "Alice" : "Bob",
          }
        : null,
  }),
}));

jest.mock("@/hooks", () => ({
  useTimerAlertIntegration: () => ({
    checkAndSendAlert: mockCheckAndSendAlert,
    resetAlert: jest.fn(),
  }),
}));

jest.mock("@/components", () => ({
  SleepMilestoneSuggestionModal: () => null,
  NoBabyScreen: () => null,
}));

jest.mock("@/contexts/time-format-context", () => ({
  useTimeFormat: () => ({ timeFormat: mockTimeFormat }),
}));

jest.mock("nativewind", () => ({
  useColorScheme: () => ({ colorScheme: "light" }),
}));

jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => <View testID="datetime-picker" {...props} />,
  };
});

jest.mock("react-native-date-picker", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => <View {...props} />,
  };
});
jest.mock("@/utils/e2e-mode", () => ({ isE2EMode: () => false }));

import SleepScreen from "./index";

describe("SleepScreen morning confirmation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveTimer = runningTimer;
    mockCanGoBack = false;
    mockTimeFormat = "12h";
    mockLockStartedBy = "user-1";
    mockSleeps = [];
    mockAuthUser = { id: "user-1", displayName: "Alice" };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("freezes while paused and counts the paused span after resume", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-06T11:00:00.000Z"));
    mockActiveTimer = {
      ...runningTimer,
      startTime: new Date("2026-08-06T10:00:00.000Z"),
      isPaused: true,
      pausedAt: new Date("2026-08-06T10:30:00.000Z"),
      totalPausedMs: 10 * 60 * 1000,
    };

    const { rerender } = render(<SleepScreen />);
    expect(screen.getByLabelText("Timer: 30:00")).toBeTruthy();

    mockActiveTimer = { ...mockActiveTimer, isPaused: false, pausedAt: undefined };
    rerender(<SleepScreen />);
    expect(screen.getByLabelText("Timer: 1:00:00")).toBeTruthy();

    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(mockCheckAndSendAlert).toHaveBeenCalledWith(60);
  });

  it("lets only the timer starter open the unnamed bounded editor", () => {
    jest.useFakeTimers();
    const now = new Date("2026-08-06T12:00:00.000Z");
    jest.setSystemTime(now);
    mockSleeps = [{ endedAt: "2026-08-06T03:30:00.000Z" }];
    mockTimeFormat = "24h";
    mockActiveTimer = {
      ...runningTimer,
      startTime: new Date(2026, 7, 6, 10, 5),
    };

    const { rerender, UNSAFE_root } = render(<SleepScreen />);
    const layoutOrder = UNSAFE_root.findAll(
      (node) =>
        node.props.testID === "running-timer-start-editor" ||
        node.props.testID === "running-timer-elapsed"
    ).map((node) => node.props.testID);
    expect(layoutOrder.indexOf("running-timer-start-editor")).toBeLessThan(
      layoutOrder.indexOf("running-timer-elapsed")
    );
    const ownerLabel = screen.getByRole("button", {
      name: "Start time: 10:05",
    });
    fireEvent.press(ownerLabel);
    expect(screen.getByTestId("datetime-picker").props.minimumDate).toEqual(
      new Date("2026-08-06T03:30:00.000Z")
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(now);

    mockTimeFormat = "12h";
    rerender(<SleepScreen />);
    expect(
      screen.getByRole("button", { name: "Start time: 10:05 AM" })
    ).toBeTruthy();
    mockLockStartedBy = "user-2";
    rerender(<SleepScreen />);
    expect(
      screen.queryByRole("button", { name: "Start time: 10:05 AM" })
    ).toBeNull();
    expect(screen.getByLabelText("Start time: 10:05 AM")).toBeTruthy();
  });

  it("computes running-editor bounds when the picker opens", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-06T10:00:00.000Z"));

    render(<SleepScreen />);

    act(() => {
      jest.setSystemTime(new Date("2026-08-06T10:20:00.000Z"));
    });
    fireEvent.press(
      screen.getByRole("button", { name: /Start time:/ })
    );

    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-06T10:20:00.000Z")
    );
  });

  it("does not offer a paused-timer start later than the pause instant", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-06T11:00:00.000Z"));
    mockActiveTimer = {
      ...runningTimer,
      isPaused: true,
      pausedAt: new Date("2026-08-06T10:30:00.000Z"),
    };

    render(<SleepScreen />);
    fireEvent.press(
      screen.getByRole("button", { name: /Start time:/ })
    );

    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-06T10:30:00.000Z")
    );
  });

  it("keeps an offline local timer editable when the lock fetch is unavailable", () => {
    mockLockStartedBy = null;
    mockActiveTimer = { ...runningTimer, lockState: "offline" };

    render(<SleepScreen />);

    expect(
      screen.getByRole("button", { name: /Start time:/ })
    ).toBeTruthy();
  });

  it("keeps a stale signed-in timer read-only after sign-out", () => {
    mockAuthUser = null;
    mockLockStartedBy = null;
    mockActiveTimer = { ...runningTimer, lockState: "owned" };

    render(<SleepScreen />);

    expect(screen.queryByRole("button", { name: /Start time:/ })).toBeNull();
    expect(screen.getByLabelText(/Start time:/)).toBeTruthy();
  });

  it("lets an account-less caregiver open the bounded start editor and commit", async () => {
    const originalPlatformOS = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    jest.useFakeTimers();
    const now = new Date("2026-08-06T12:00:00.000Z");
    const selectedTime = new Date(2026, 7, 6, 9, 45);
    jest.setSystemTime(now);
    mockAuthUser = null;
    mockLockStartedBy = null;
    mockTimeFormat = "24h";
    mockSleeps = [{ endedAt: "2026-08-06T03:30:00.000Z" }];
    mockActiveTimer = {
      ...runningTimer,
      startTime: new Date(2026, 7, 6, 10, 5),
      lockState: "accountless",
    };

    try {
      render(<SleepScreen />);
      fireEvent.press(
        screen.getByRole("button", { name: "Start time: 10:05" })
      );
      const picker = screen.getByTestId("bounded-android-datetime-picker");
      expect(picker.props.minimumDate).toEqual(
        new Date("2026-08-06T03:30:00.000Z")
      );
      expect(picker.props.maximumDate).toEqual(now);
      fireEvent(picker, "dateChange", selectedTime);
      await act(async () => {
        fireEvent.press(screen.getByRole("button", { name: "Done" }));
      });
      expect(mockEditSleepStartTime).toHaveBeenCalledWith(selectedTime);
    } finally {
      Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
    }
  });

  it("keeps an owned local timer editable during a transient lock fetch failure", () => {
    mockLockStartedBy = null;
    mockActiveTimer = { ...runningTimer, lockState: "owned" };

    render(<SleepScreen />);

    expect(
      screen.getByRole("button", { name: /Start time:/ })
    ).toBeTruthy();
  });

  it("writes the running picker value through the sleep provider", async () => {
    const originalPlatformOS = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-06T12:00:00.000Z"));
    mockActiveTimer = {
      ...runningTimer,
      startTime: new Date("2026-08-06T11:30:00.000Z"),
    };
    try {
      render(<SleepScreen />);
      fireEvent.press(
        screen.getByRole("button", { name: /Start time:/ })
      );
      const selectedTime = new Date("2026-08-06T11:23:00.000Z");
      fireEvent(
        screen.getByTestId("bounded-android-datetime-picker"),
        "dateChange",
        selectedTime
      );
      await act(async () => {
        fireEvent.press(screen.getByRole("button", { name: "Done" }));
      });

      expect(mockEditSleepStartTime).toHaveBeenCalledWith(
        selectedTime
      );
    } finally {
      Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
    }
  });

  it("returns to tabs after stopping a cold-opened sleep timer", async () => {
    render(<SleepScreen />);

    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Wake up" }));
    });

    expect(mockStopSleep).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("lets a caregiver close a cold-opened sleep screen in production", () => {
    render(<SleepScreen />);

    fireEvent.press(screen.getByRole("button", { name: "Close" }));

    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("returns to the previous screen after stopping a sleep timer when history exists", async () => {
    mockCanGoBack = true;
    render(<SleepScreen />);

    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Wake up" }));
    });

    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("returns to the previous screen when a caregiver closes the sleep screen with history", () => {
    mockCanGoBack = true;
    render(<SleepScreen />);

    fireEvent.press(screen.getByRole("button", { name: "Close" }));

    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("keeps the running timer usable while answering the inline question", async () => {
    render(<SleepScreen />);

    expect(screen.getByText("Was this the first nap or back to sleep?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Wake up" })).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Back to sleep" }));
    });

    expect(mockConfirmMorningSleep).toHaveBeenCalledWith("sleep-1", "night_continuation");
  });
});

describe("SleepScreen custom start time", () => {
  beforeEach(() => {
    mockActiveTimer = null;
    mockTimeFormat = "24h";
  });

  it("reacts to the current preference and starts at the selected time", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2020, 0, 1, 16, 0));
    const selectedTime = new Date(2020, 0, 1, 14, 30);
    const { rerender } = render(<SleepScreen />);

    fireEvent.press(screen.getByRole("button", { name: "Started earlier" }));
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, selectedTime);

    expect(screen.getByText("Start time: 14:30")).toBeTruthy();

    mockTimeFormat = "12h";
    rerender(<SleepScreen />);

    expect(screen.getByText("Start time: 2:30 PM")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Start sleep" }));

    await waitFor(() => {
      expect(mockStartSleep).toHaveBeenCalledWith("nap", selectedTime);
    });
  });

  it("computes Started earlier bounds when the picker opens", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-08-06T10:00:00.000Z"));

    render(<SleepScreen />);

    act(() => {
      jest.setSystemTime(new Date("2026-08-06T10:20:00.000Z"));
    });
    fireEvent.press(screen.getByRole("button", { name: "Started earlier" }));

    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-06T10:20:00.000Z")
    );
  });

  it("renders a bounded native Android picker for Started earlier", () => {
    const originalPlatformOS = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });

    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 0, 2, 10, 0));
    try {
      render(<SleepScreen />);
      fireEvent.press(screen.getByRole("button", { name: "Started earlier" }));
      const picker = screen.getByTestId("bounded-android-datetime-picker");
      expect(picker.props.mode).toBe("datetime");
      expect(picker.props.is24hourSource).toBe("locale");
      expect(picker.props.locale).toBe("en_GB");
      expect(picker.props.minimumDate).toEqual(
        new Date(2026, 0, 1, 22, 0)
      );
      expect(picker.props.maximumDate).toEqual(new Date(2026, 0, 2, 10, 0));
    } finally {
      Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
    }
  });

  it("accepts an arbitrary in-range native Android value for Started earlier", async () => {
    const originalPlatformOS = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 0, 2, 10, 0));

    try {
      render(<SleepScreen />);
      fireEvent.press(screen.getByRole("button", { name: "Started earlier" }));
      const selectedTime = new Date(2026, 0, 2, 9, 37);
      fireEvent(
        screen.getByTestId("bounded-android-datetime-picker"),
        "dateChange",
        selectedTime
      );
      fireEvent.press(screen.getByRole("button", { name: "Done" }));
      fireEvent.press(screen.getByRole("button", { name: "Start sleep" }));

      await waitFor(() => {
        expect(mockStartSleep).toHaveBeenCalledWith("nap", selectedTime);
      });
    } finally {
      jest.useRealTimers();
      Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
    }
  });

  it("keeps the iOS datetime bounds and Done dismissal", () => {
    const originalPlatformOS = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    jest.useFakeTimers();
    const now = new Date(2026, 0, 2, 10, 0);
    jest.setSystemTime(now);

    try {
      render(<SleepScreen />);
      fireEvent.press(screen.getByRole("button", { name: "Started earlier" }));

      const picker = screen.getByTestId("datetime-picker");
      expect(picker.props.mode).toBe("datetime");
      expect(picker.props.minimumDate).toEqual(new Date(2026, 0, 1, 22, 0));
      expect(picker.props.maximumDate).toEqual(now);
      expect(picker.props.is24Hour).toBeUndefined();

      fireEvent.press(screen.getByRole("button", { name: "Done" }));
      expect(screen.queryByTestId("datetime-picker")).toBeNull();
    } finally {
      jest.useRealTimers();
      Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
    }
  });
});


describe("SleepScreen discard timer", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-10-12T08:05:00.000Z"));
    mockActiveTimer = {
      ...runningTimer,
      startTime: new Date("2026-10-12T08:00:00.000Z"),
    };
    mockAuthUser = { id: "user-1", displayName: "Alice" };
    mockLockStartedBy = "user-1";
    mockCanGoBack = false;
    jest
      .spyOn(jest.requireMock("react-i18next"), "useTranslation")
      .mockReturnValue({
        t: (key: string, options?: Record<string, string>) =>
          ({
            "common.discardTimer": "Discard timer",
            "common.discardTimerBody": `${options?.elapsed} will not be saved. The timer is cleared on every phone.`,
            "common.keepTiming": "Keep timing",
            "common.discard": "Discard",
            "sleep.discardTimerTitle": "Discard this sleep?",
          })[key] ?? key,
      });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each([false, true])(
    "shows the line below the hint and confirms with elapsed time (paused=%s)",
    async (isPaused) => {
      mockActiveTimer = {
        ...mockActiveTimer!,
        isPaused,
        pausedAt: isPaused ? new Date("2026-10-12T08:03:00.000Z") : undefined,
      };
      const alert = jest
        .spyOn(Alert, "alert")
        .mockImplementation(() => undefined);
      render(<SleepScreen />);
      const link = screen.getByRole("button", { name: "Discard timer" });
      const renderedText = (node: unknown): string[] => {
        if (typeof node === "string") return [node];
        if (!node || typeof node !== "object") return [];
        if (Array.isArray(node)) return node.flatMap(renderedText);
        return renderedText((node as { children?: unknown }).children);
      };
      const text = renderedText(screen.toJSON());
      expect(text[text.indexOf("✕ ") - 1]).toBe(
        isPaused ? "common.tapToResume" : "sleep.tapToStop"
      );
      fireEvent.press(link);
      expect(alert).toHaveBeenCalledWith(
        "Discard this sleep?",
        `${isPaused ? "3:00" : "5:00"} will not be saved. The timer is cleared on every phone.`,
        [
          expect.objectContaining({
            text: "Keep timing",
            style: "cancel",
            isPreferred: true,
          }),
          expect.objectContaining({ text: "Discard", style: "destructive" }),
        ]
      );
      const buttons = alert.mock.calls[0][2]!;
      await act(async () => {
        buttons[0].onPress?.();
      });
      expect(mockDiscardSleep).not.toHaveBeenCalled();
      expect(mockStopSleep).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
      await act(async () => {
        await buttons[1].onPress?.();
      });
      expect(mockDiscardSleep).toHaveBeenCalledTimes(1);
      expect(mockStopSleep).not.toHaveBeenCalled();
      expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    }
  );

  it("always confirms a timer under a minute and closes via back when available", async () => {
    mockActiveTimer = {
      ...mockActiveTimer!,
      startTime: new Date("2026-10-12T08:04:30.000Z"),
    };
    mockCanGoBack = true;
    const alert = jest
      .spyOn(Alert, "alert")
      .mockImplementation(() => undefined);
    render(<SleepScreen />);
    fireEvent.press(screen.getByRole("button", { name: "Discard timer" }));
    expect(alert.mock.calls[0][1]).toContain("0:30 will not be saved");
    expect(mockDiscardSleep).not.toHaveBeenCalled();
    await act(async () => {
      await alert.mock.calls[0][2]![1].onPress?.();
    });
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it.each(["refused", "failed"])("keeps the sheet open when discard is %s", async (outcome) => {
    const error = new Error("discard failed");
    const logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
    if (outcome === "refused") mockDiscardSleep.mockResolvedValueOnce(false);
    else mockDiscardSleep.mockRejectedValueOnce(error);
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    render(<SleepScreen />);
    fireEvent.press(screen.getByRole("button", { name: "Discard timer" }));
    const confirm = alert.mock.calls[0][2]![1].onPress!;
    await act(async () => { await confirm(); });
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    if (outcome === "failed") {
      expect(logged).toHaveBeenCalledWith("[SleepScreen] Failed to discard timer:", error);
    }
  });

  it("hides discard for another household member", () => {
    mockLockStartedBy = "user-2";
    render(<SleepScreen />);
    expect(screen.queryByRole("button", { name: "Discard timer" })).toBeNull();
    expect(screen.getByTestId("stop-timer-button")).toBeTruthy();
  });

  it.each(["accountless", "offline"])(
    "shows discard for a local %s owner without a lock",
    (lockState) => {
      mockLockStartedBy = null;
      if (lockState === "accountless") mockAuthUser = null;
      mockActiveTimer = { ...mockActiveTimer!, lockState };
      render(<SleepScreen />);
      expect(
        screen.getByRole("button", { name: "Discard timer" })
      ).toBeTruthy();
    }
  );
});

describe("SleepScreen running timer note", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    mockActiveTimer = { ...runningTimer };
    mockAuthUser = { id: "user-1", displayName: "Alice" };
    mockLockStartedBy = "user-1";
  });

  async function typeNote(text: string) {
    fireEvent.press(await screen.findByTestId("timer-note-row"));
    fireEvent.changeText(screen.getByTestId("timer-note-input"), text);
    fireEvent.press(screen.getByRole("button", { name: "Done" }));
  }

  it("shows Add note under the start time, opens a notes field and folds it on Done", async () => {
    render(<SleepScreen />);
    const row = await screen.findByRole("button", { name: "common.addNote" });
    expect(within(row).getByText("common.addNote")).toBeTruthy();
    const order = screen
      .getAllByTestId(/^(running-timer-start-editor|timer-note-row|running-timer-elapsed)$/)
      .map((node) => node.props.testID);
    expect(order).toEqual([
      "running-timer-start-editor",
      "timer-note-row",
      "running-timer-elapsed",
    ]);

    fireEvent.press(row);
    expect(screen.getByText("common.notes")).toBeTruthy();
    expect(screen.getByTestId("timer-note-input").props.placeholder).toBe(
      "sleep.notesPlaceholder"
    );
    expect(screen.queryByTestId("timer-note-row")).toBeNull();

    fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("timer-note-input")).toBeNull();
    expect(screen.getByRole("button", { name: "Wake up" })).toBeTruthy();
  });

  it("shows the first non-blank line with the Edit note label and returns to Add note when cleared", async () => {
    render(<SleepScreen />);
    await typeNote("\n   \n  Fell asleep in the pram  \nwoke once");

    const row = screen.getByRole("button", { name: "common.editNote" });
    expect(within(row).getByText("Fell asleep in the pram").props.numberOfLines).toBe(1);
    expect(await TimerNoteStorage.get("sleep", "baby-1")).toBe(
      "\n   \n  Fell asleep in the pram  \nwoke once"
    );

    fireEvent.press(row);
    expect(screen.getByTestId("timer-note-input").props.value).toBe(
      "\n   \n  Fell asleep in the pram  \nwoke once"
    );
    fireEvent.changeText(screen.getByTestId("timer-note-input"), "  \n ");
    fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "common.addNote" })).toBeTruthy();
  });

  it("keeps the note after leaving the screen or restarting the app, and lets it change while paused", async () => {
    const first = render(<SleepScreen />);
    await typeNote("first version");
    first.unmount();

    mockActiveTimer = {
      ...runningTimer,
      isPaused: true,
      pausedAt: new Date("2026-07-25T08:40:00.000Z"),
    };
    render(<SleepScreen />);
    expect(await screen.findByText("first version")).toBeTruthy();

    await typeNote("changed while paused");
    expect(screen.getByText("changed while paused")).toBeTruthy();
    expect(await TimerNoteStorage.get("sleep", "baby-1")).toBe("changed while paused");
  });

  it("starts a later timer with no note once the earlier timer has ended", async () => {
    const first = render(<SleepScreen />);
    await typeNote("for this sleep only");
    first.unmount();
    await TimerNoteStorage.clear("sleep", "baby-1");

    mockActiveTimer = {
      ...runningTimer,
      timerInstanceId: "timer-2",
      startTime: new Date("2026-07-25T12:00:00.000Z"),
    };
    render(<SleepScreen />);

    expect(await screen.findByRole("button", { name: "common.addNote" })).toBeTruthy();
    expect(screen.queryByText("for this sleep only")).toBeNull();
  });
});
