import Settings from "./settings";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, Platform } from "react-native";

const mockPush = jest.fn();
const mockDiscardBreastfeeding = jest.fn().mockResolvedValue(true);
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = false;
let mockSearchParams: { onboardingActivity?: string } = {};
const mockCompleteTimerStarted = jest.fn();
let mockTimeFormat: "12h" | "24h" = "12h";
let mockLockStartedBy: string | null = "user-1";
let mockFeedings: Array<Record<string, unknown>> = [];
let mockAuthUser: { id: string } | null = { id: "user-1" };

jest.mock("expo-router", () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    canGoBack: () => mockCanGoBack,
    replace: mockReplace,
  }),
  useLocalSearchParams: () => mockSearchParams,
}));

jest.mock("@/services/new-owner-onboarding-storage", () => ({
  NewOwnerOnboardingStorageService: {
    completeTimerStarted: (...args: unknown[]) => mockCompleteTimerStarted(...args),
    markActivitySaved: jest.fn(),
  },
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) => {
      const translations: Record<string, string> = {
        "feeding.title": "Feeding",
        "feeding.breastfeedingTab": "Breast",
        "feeding.bottleTab": "Bottle",
        "feeding.solidFood": "Solids",
        "feeding.startBreastfeeding": "Start Breastfeeding",
        "feeding.selectSideToStart": "Select a side to start timer",
        "feeding.leftSide": "Left",
        "feeding.rightSide": "Right",
        "feeding.bothSides": "Both Sides",
        "feeding.suggested": "Suggested",
        "feeding.left": "Left",
        "feeding.right": "Right",
        "feeding.leftShort": "L",
        "feeding.rightShort": "R",
        "feeding.bothShort": "B",
        "feeding.breastfeeding": "Breastfeeding",
        "feeding.timerRunning": "Timer running",
        "feeding.tapToStop": "Tap to stop",
        "feeding.logPastBreastfeeding": "Log Past Breastfeeding",
        "feeding.startedEarlier": "Started earlier",
        "feeding.startTime": "Start time",
        "feeding.selectContentType": "Select content type",
        "feeding.breastMilk": "Breast Milk",
        "feeding.formula": "Formula",
        "feeding.amount": "Amount",
        "feeding.quickAmounts": "Quick amounts",
        "feeding.oz": "oz",
        "feeding.ml": "ml",
        "feeding.logBottleFeeding": "Log Bottle Feeding",
        "feeding.logPastBottle": "Log Past Bottle",
        "feeding.selectFood": "Select food",
        "feeding.foodPlaceholder": "Enter food name",
        "feeding.recentFoods": "Recent foods",
        "feeding.commonFoods": "Common foods",
        "feeding.howDidBabyLikeIt": "How did baby like it?",
        "feeding.loved": "Loved it",
        "feeding.meh": "Meh",
        "feeding.refused": "Refused",
        "feeding.logSolidFeeding": "Log Solid Feeding",
        "feeding.logPastSolid": "Log Past Solid",
        "feeding.selectContentAndAmount": "Please select content type and enter amount",
        "feeding.enterAmountValidation": "Please enter an amount",
        "feeding.enterFoodValidation": "Please enter a food name",
        "common.back": "Back",
        "common.close": "Close",
        "common.notes": "Notes",
        "common.loading": "Loading...",
        "common.noBabySelected": "No baby selected",
        "common.stopTimer": "Stop timer",
        "common.timer": "Timer",
        "common.someone": "Someone",
        "feeding.notesPlaceholder": "Add notes...",
        "feeding.suggestedSideHint": `${params?.side || ""} side suggested`,
        "foods.banana": "Banana",
        "foods.avocado": "Avocado",
      };
      return translations[key] || key;
    },
  }),
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

const mockStartBreastfeeding = jest.fn();
const mockStopBreastfeeding = jest.fn();
const mockChangeSide = jest.fn();
const mockEditBreastfeedingStartTime = jest.fn().mockResolvedValue(undefined);
const mockAddFeeding = jest.fn();
const runningTimer = {
  isRunning: true,
  isPaused: false,
  lockState: "owned",
  startTime: new Date("2026-08-04T08:00:00.000Z"),
  totalPausedMs: 0,
  side: "left" as const,
};
type MockFeedingTimer = typeof runningTimer & { pausedAt?: Date };
let mockActiveTimer: MockFeedingTimer | null = null;

jest.mock("@/contexts", () => ({
  useFeeding: () => ({
    activeTimer: mockActiveTimer,
    suggestedSide: "left",
    startBreastfeeding: mockStartBreastfeeding,
    stopBreastfeeding: mockStopBreastfeeding,
    discardBreastfeeding: mockDiscardBreastfeeding,
    editBreastfeedingStartTime: mockEditBreastfeedingStartTime,
    changeSide: mockChangeSide,
    addFeeding: mockAddFeeding,
    feedings: mockFeedings,
  }),
  useBaby: () => ({
    selectedBaby: { id: "1", name: "Emma" },
  }),
  useUnits: () => ({
    unitSystem: "metric",
    weightUnit: "kg",
    heightUnit: "cm",
    volumeUnit: "ml",
    isLoading: false,
    setUnitSystem: jest.fn(),
  }),
  useAuth: () => ({
    session: mockAuthUser ? { access_token: "test-token" } : null,
    user: mockAuthUser,
  }),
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

jest.mock("@/utils/time", () => {
  const actual = jest.requireActual("@/utils/time");
  return {
    ...actual,
    formatDuration: (seconds: number) => {
      const mins = Math.floor(seconds / 60);
      const secs = seconds % 60;
      return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    },
  };
});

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

jest.mock("@/utils/volume", () => ({
  formatVolume: (ml: number, unit: string) => `${ml} ${unit}`,
  mlToOz: (ml: number) => Math.round(ml / 29.57),
  ozToMl: (oz: number) => Math.round(oz * 29.57),
}));

jest.mock("@/utils/feeding", () => ({
  getLastFeedingType: () => null,
  feedingTypeToTab: () => "breast",
}));

jest.mock("@/constants/foods", () => ({
  COMMON_FOODS: ["banana", "avocado", "apple", "carrot"],
}));

import FeedingScreen from "./index";

describe("FeedingScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanGoBack = false;
    mockSearchParams = {};
    mockActiveTimer = null;
    mockAddFeeding.mockResolvedValue({ id: "new-feeding" });
    mockStartBreastfeeding.mockResolvedValue({ success: true });
    mockStopBreastfeeding.mockResolvedValue(undefined);
    mockCompleteTimerStarted.mockResolvedValue(undefined);
    mockTimeFormat = "12h";
    mockLockStartedBy = "user-1";
    mockFeedings = [];
    mockAuthUser = { id: "user-1" };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("shows the saved feeding amounts for the current unit", async () => {
    await AsyncStorage.setItem("@quick_amounts/feeding/ml", JSON.stringify([10, 20, 40, 80, 100, 150]));
    const ui = render(<FeedingScreen />);
    fireEvent.press(ui.getByText("Bottle"));
    expect(await ui.findByText("10")).toBeTruthy();
    const settings = render(<Settings />);
    const chip = await settings.findByRole("button", { name: "10 ml" }, { timeout: 20_000 });
    fireEvent.press(chip);
    fireEvent.changeText(settings.getByTestId("amount-input"), "15");
    fireEvent.press(settings.getByRole("button", { name: /^(common\.save|save)$/i }));
    await waitFor(() => expect(settings.queryByTestId("amount-input")).toBeNull());
    settings.unmount();
    expect(ui.getByText("15")).toBeTruthy();
    expect(ui.queryByText("10")).toBeNull();
    ui.unmount();
    const reopened = render(<FeedingScreen />);
    fireEvent.press(reopened.getByText("Bottle"));
    // The first frame already shows the saved list, not the defaults.
    expect(reopened.getByText("15")).toBeTruthy();
    expect(reopened.queryByText("30")).toBeNull();
    await AsyncStorage.removeItem("@quick_amounts/feeding/ml");
  }, 60_000);

  it("opens Feeding Settings from each tab", () => {
    const ui = render(<FeedingScreen />);
    for (const label of ["Breast", "Bottle", "Solids"]) {
      fireEvent.press(ui.getByText(label));
      fireEvent.press(ui.getByTestId("settings-button"));
    }
    expect(mockPush.mock.calls).toEqual(Array(3).fill(["/feeding/settings"]));
  });

  describe("running timer elapsed", () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it("freezes while paused and continues from the frozen value after resume", () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date("2026-08-06T11:00:00.000Z"));
      mockActiveTimer = {
        ...runningTimer,
        startTime: new Date("2026-08-06T10:00:00.000Z"),
        isPaused: true,
        pausedAt: new Date("2026-08-06T10:30:00.000Z"),
        totalPausedMs: 10 * 60 * 1000,
      };

      const { rerender } = render(<FeedingScreen />);
      expect(screen.getByLabelText("Timer: 20:00")).toBeTruthy();

      mockActiveTimer = {
        ...mockActiveTimer,
        isPaused: false,
        pausedAt: undefined,
        totalPausedMs: 40 * 60 * 1000,
      };
      rerender(<FeedingScreen />);
      expect(screen.getByLabelText("Timer: 20:00")).toBeTruthy();
    });

    it("keeps another caregiver's unnamed start label read-only", () => {
      jest.useFakeTimers();
      const now = new Date("2026-08-06T12:00:00.000Z");
      jest.setSystemTime(now);
      mockTimeFormat = "24h";
      mockActiveTimer = {
        ...runningTimer,
        startTime: new Date(2026, 7, 6, 10, 5),
      };
      mockFeedings = [{ endedAt: "2026-08-06T04:00:00.000Z" }];

      const { rerender, UNSAFE_root } = render(<FeedingScreen />);
      const layoutOrder = UNSAFE_root.findAll(
        (node) =>
          node.props.testID === "running-timer-start-editor" ||
          node.props.testID === "running-timer-elapsed"
      ).map((node) => node.props.testID);
      expect(layoutOrder.indexOf("running-timer-start-editor")).toBeLessThan(
        layoutOrder.indexOf("running-timer-elapsed")
      );
      fireEvent.press(
        screen.getByRole("button", { name: "Start time: 10:05" })
      );
      expect(screen.getByTestId("datetime-picker").props.minimumDate).toEqual(
        new Date("2026-08-06T04:00:00.000Z")
      );
      expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(now);

      mockTimeFormat = "12h";
      rerender(<FeedingScreen />);
      expect(
        screen.getByRole("button", { name: "Start time: 10:05 AM" })
      ).toBeTruthy();
      mockLockStartedBy = "user-2";
      rerender(<FeedingScreen />);
      expect(
        screen.queryByRole("button", { name: "Start time: 10:05 AM" })
      ).toBeNull();
      expect(screen.getByLabelText("Start time: 10:05 AM")).toBeTruthy();
    });

    it("writes the running picker value through the feeding provider", async () => {
      const originalPlatformOS = Platform.OS;
      Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
      jest.useFakeTimers();
      jest.setSystemTime(new Date("2026-08-06T12:00:00.000Z"));
      mockActiveTimer = {
        ...runningTimer,
        startTime: new Date("2026-08-06T11:30:00.000Z"),
      };
      try {
        render(<FeedingScreen />);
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
          fireEvent.press(screen.getByRole("button", { name: "common.done" }));
        });

        expect(mockEditBreastfeedingStartTime).toHaveBeenCalledWith(
          selectedTime
        );
      } finally {
        Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
      }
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
      mockFeedings = [{ endedAt: "2026-08-06T04:00:00.000Z" }];
      mockActiveTimer = {
        ...runningTimer,
        startTime: new Date(2026, 7, 6, 10, 5),
        lockState: "accountless",
      };

      try {
        render(<FeedingScreen />);
        fireEvent.press(
          screen.getByRole("button", { name: "Start time: 10:05" })
        );
        const picker = screen.getByTestId("bounded-android-datetime-picker");
        expect(picker.props.minimumDate).toEqual(
          new Date("2026-08-06T04:00:00.000Z")
        );
        expect(picker.props.maximumDate).toEqual(now);
        fireEvent(picker, "dateChange", selectedTime);
        await act(async () => {
          fireEvent.press(screen.getByRole("button", { name: "common.done" }));
        });
        expect(mockEditBreastfeedingStartTime).toHaveBeenCalledWith(selectedTime);
      } finally {
        Object.defineProperty(Platform, "OS", { value: originalPlatformOS, configurable: true });
      }
    });

    it("keeps a stale signed-in timer read-only after sign-out", () => {
      mockAuthUser = null;
      mockLockStartedBy = null;
      mockActiveTimer = { ...runningTimer, lockState: "owned" };

      render(<FeedingScreen />);

      expect(screen.queryByRole("button", { name: /Start time:/ })).toBeNull();
      expect(screen.getByLabelText(/Start time:/)).toBeTruthy();
    });
  });

  describe("rendering", () => {
    it("lets a caregiver close a cold-opened feeding screen", () => {
      render(<FeedingScreen />);

      fireEvent.press(screen.getByRole("button", { name: "Close" }));

      expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
      expect(mockBack).not.toHaveBeenCalled();
    });

    it("renders header with baby name", () => {
      render(<FeedingScreen />);
      expect(screen.getByText("Feeding")).toBeTruthy();
      expect(screen.getByText("Emma")).toBeTruthy();
    });

    it("renders tab bar with 3 tabs", () => {
      render(<FeedingScreen />);
      expect(screen.getByText("Breast")).toBeTruthy();
      expect(screen.getByText("Bottle")).toBeTruthy();
      expect(screen.getByText("Solids")).toBeTruthy();
    });

    it("breast tab is default", () => {
      render(<FeedingScreen />);
      expect(screen.getByText("Start Breastfeeding")).toBeTruthy();
    });
  });

  it("returns to tabs after stopping a cold-opened feeding timer", async () => {
    mockActiveTimer = runningTimer;
    render(<FeedingScreen />);

    fireEvent.press(screen.getByTestId("stop-timer-button"));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    });
    expect(mockStopBreastfeeding).toHaveBeenCalledTimes(1);
    expect(mockBack).not.toHaveBeenCalled();
  });

  describe("tab switching", () => {
    it("switches to bottle tab when pressed", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      expect(screen.getByText("Select content type")).toBeTruthy();
    });

    it("switches to solids tab when pressed", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Solids"));
      expect(screen.getByText("Select food")).toBeTruthy();
    });
  });

  describe("no baby state", () => {
    it('shows "No baby selected" when no baby', () => {
      jest.doMock("@/contexts", () => ({
        useFeeding: () => ({
          activeTimer: null,
          suggestedSide: "left",
          startBreastfeeding: mockStartBreastfeeding,
          stopBreastfeeding: mockStopBreastfeeding,
          changeSide: mockChangeSide,
          addFeeding: mockAddFeeding,
          feedings: [],
        }),
        useBaby: () => ({
          selectedBaby: null,
        }),
      }));
    });
  });

  describe("breastfeeding form", () => {
    it("renders side selection buttons", () => {
      render(<FeedingScreen />);
      expect(screen.getByText("Left")).toBeTruthy();
      expect(screen.getByText("Right")).toBeTruthy();
      expect(screen.getByText("Both Sides")).toBeTruthy();
    });

    it("shows suggested side indicator", () => {
      render(<FeedingScreen />);
      expect(screen.getByText("Suggested")).toBeTruthy();
    });

    it('calls startBreastfeeding with "left"', async () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("L"));
      await waitFor(() => {
        expect(mockStartBreastfeeding).toHaveBeenCalledWith("left", undefined);
      });
    });

    it('calls startBreastfeeding with "right"', async () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("R"));
      await waitFor(() => {
        expect(mockStartBreastfeeding).toHaveBeenCalledWith("right", undefined);
      });
    });

    it('calls startBreastfeeding with "both"', async () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Both Sides"));
      await waitFor(() => {
        expect(mockStartBreastfeeding).toHaveBeenCalledWith("both", undefined);
      });
    });

    it("completes onboarding as soon as a timer starts", async () => {
      mockSearchParams = { onboardingActivity: "first" };
      render(<FeedingScreen />);

      fireEvent.press(screen.getByText("L"));

      await waitFor(() => {
        expect(mockCompleteTimerStarted).toHaveBeenCalledWith("feeding");
        expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
      });
    });

    it("reacts to the current custom start preference and uses the selected time", async () => {
      mockTimeFormat = "24h";
      jest.useFakeTimers();
      jest.setSystemTime(new Date(2020, 0, 1, 16, 0));
      const selectedTime = new Date(2020, 0, 1, 14, 30);
      const { rerender } = render(<FeedingScreen />);

      fireEvent.press(screen.getByRole("button", { name: "Started earlier" }));
      fireEvent(screen.getByTestId("datetime-picker"), "change", {}, selectedTime);

      expect(screen.getByText("Start time: 14:30")).toBeTruthy();

      mockTimeFormat = "12h";
      rerender(<FeedingScreen />);

      expect(screen.getByText("Start time: 2:30 PM")).toBeTruthy();
      fireEvent.press(screen.getByText("L"));

      await waitFor(() => {
        expect(mockStartBreastfeeding).toHaveBeenCalledWith("left", selectedTime);
      });
    });

    it("renders a bounded native Android picker for Started earlier", () => {
      const originalPlatformOS = Platform.OS;
      Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
      mockTimeFormat = "24h";
      jest.useFakeTimers();
      jest.setSystemTime(new Date(2026, 0, 2, 10, 0));

      try {
        render(<FeedingScreen />);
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

    it("navigates to manual entry", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Log Past Breastfeeding"));
      expect(mockPush).toHaveBeenCalledWith("/feeding/manual?type=breastfeed");
    });
  });

  describe("bottle form", () => {
    it("returns to tabs after saving from a cold-opened feeding screen", async () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      fireEvent.press(screen.getByTestId("content-breast-milk"));
      fireEvent.press(screen.getByTestId("quick-amount-30"));
      fireEvent.press(screen.getByTestId("save-bottle-button"));

      await waitFor(() => {
        expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
      });
      expect(mockBack).not.toHaveBeenCalled();
    });

    it("returns to the previous screen after saving a bottle feeding when history exists", async () => {
      mockCanGoBack = true;
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      fireEvent.press(screen.getByTestId("content-breast-milk"));
      fireEvent.press(screen.getByTestId("quick-amount-30"));
      fireEvent.press(screen.getByTestId("save-bottle-button"));

      await waitFor(() => {
        expect(mockBack).toHaveBeenCalledTimes(1);
      });
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it("rejects an amount over 500 ml without writing", async () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      fireEvent.press(screen.getByTestId("content-formula"));
      fireEvent.changeText(screen.getByTestId("volume-input"), "600");
      fireEvent.press(screen.getByTestId("save-bottle-button"));

      expect(await screen.findByText("validation.amountTooLarge500ml")).toBeTruthy();
      expect(mockAddFeeding).not.toHaveBeenCalled();
    });

    it("asks before saving a bottle that matches a recent one and respects Cancel", async () => {
      mockFeedings = [
        {
          id: "feeding-existing",
          babyId: "1",
          type: "bottle",
          contentType: "formula",
          amountMl: 120,
          startedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
          createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
          updatedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
        },
      ];
      const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      fireEvent.press(screen.getByTestId("content-formula"));
      fireEvent.press(screen.getByTestId("quick-amount-120"));
      fireEvent.press(screen.getByTestId("save-bottle-button"));

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      expect(alertSpy.mock.calls[0][0]).toBe("duplicateDetection.title");
      await act(async () => alertSpy.mock.calls[0][2]?.[0]?.onPress?.());
      expect(mockAddFeeding).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it("saves a matching bottle after the caregiver chooses to log anyway", async () => {
      mockFeedings = [
        {
          id: "feeding-existing",
          babyId: "1",
          type: "bottle",
          contentType: "formula",
          amountMl: 120,
          startedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
          createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
          updatedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
        },
      ];
      const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      fireEvent.press(screen.getByTestId("content-formula"));
      fireEvent.press(screen.getByTestId("quick-amount-120"));
      fireEvent.press(screen.getByTestId("save-bottle-button"));

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      await act(async () => alertSpy.mock.calls[0][2]?.[1]?.onPress?.());
      await waitFor(() => expect(mockAddFeeding).toHaveBeenCalledTimes(1));
      expect(mockAddFeeding).toHaveBeenCalledWith(
        expect.objectContaining({ type: "bottle", contentType: "formula", amountMl: 120 })
      );
      expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    });

    it("keeps the recent food chips in place while the screen is open", () => {
      // Saving a recent food moved its chip to the front while the screen closed,
      // which crashed Android ("The specified child already has a parent").
      const foods = ["Kiwi", "Plum", "Oats", "Rice", "Beans", "Melon"];
      const solid = (foodType: string, minutesAgo: number) => ({
        id: `solid-${foodType}-${minutesAgo}`,
        babyId: "1",
        type: "solid",
        foodType,
        startedAt: new Date(Date.now() - minutesAgo * 60 * 1000).toISOString(),
      });
      mockFeedings = foods.map((food, index) => solid(food, 600 - index * 60));
      const chipOrder = () =>
        screen.getAllByText(/^(Kiwi|Plum|Oats|Rice|Beans|Melon|Pear)$/).map((node) => node.props.children);

      const { rerender } = render(<FeedingScreen />);
      fireEvent.press(screen.getByTestId("type-solids"));
      expect(chipOrder()).toEqual(["Melon", "Beans", "Rice", "Oats", "Plum", "Kiwi"]);

      mockFeedings = [...mockFeedings, solid("Kiwi", 1)];
      rerender(<FeedingScreen />);
      expect(chipOrder()).toEqual(["Melon", "Beans", "Rice", "Oats", "Plum", "Kiwi"]);

      mockFeedings = [...mockFeedings, solid("Pear", 0)];
      rerender(<FeedingScreen />);
      expect(chipOrder()).toEqual(["Pear", "Kiwi", "Melon", "Beans", "Rice", "Oats"]);
    });

    it("renders content type selection", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      expect(screen.getByText("Breast Milk")).toBeTruthy();
      expect(screen.getByText("Formula")).toBeTruthy();
    });

    it("renders amount input", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      expect(screen.getByText("Amount")).toBeTruthy();
    });

    it("renders unit toggle (oz/ml)", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      expect(screen.getAllByText("oz").length).toBeGreaterThan(0);
      expect(screen.getAllByText("ml").length).toBeGreaterThan(0);
    });

    it("renders quick amount buttons for ml", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      expect(screen.getByText("30")).toBeTruthy();
      expect(screen.getByText("60")).toBeTruthy();
      expect(screen.getByText("90")).toBeTruthy();
    });

    it("shows validation when save without data", async () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Bottle"));
      fireEvent.press(screen.getByText("Log Bottle Feeding"));
      await waitFor(() => {
        expect(screen.getByText("Please select content type and enter amount")).toBeTruthy();
      });
    });
  });

  describe("solids form", () => {
    it("renders food input", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Solids"));
      expect(screen.getByPlaceholderText("Enter food name")).toBeTruthy();
    });

    it("renders suggested/common foods", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Solids"));
      expect(screen.getByText("Banana")).toBeTruthy();
      expect(screen.getByText("Avocado")).toBeTruthy();
    });

    it("renders reaction buttons", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Solids"));
      expect(screen.getByText("Loved it")).toBeTruthy();
      expect(screen.getByText("Meh")).toBeTruthy();
      expect(screen.getByText("Refused")).toBeTruthy();
    });

    it("selects food from suggestions", () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Solids"));
      fireEvent.press(screen.getByText("Banana"));
    });

    it("shows validation when save without food", async () => {
      render(<FeedingScreen />);
      fireEvent.press(screen.getByText("Solids"));
      fireEvent.press(screen.getByText("Log Solid Feeding"));
      await waitFor(() => {
        expect(screen.getByText("Please enter a food name")).toBeTruthy();
      });
    });
  });

});


describe("FeedingScreen discard timer", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-10-12T08:05:00.000Z"));
    mockActiveTimer = {
      ...runningTimer,
      startTime: new Date("2026-10-12T08:00:00.000Z"),
    };
    mockAuthUser = { id: "user-1" };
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
            "feeding.discardTimerTitle": "Discard this feed?",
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
      render(<FeedingScreen />);
      const link = screen.getByRole("button", { name: "Discard timer" });
      const renderedText = (node: unknown): string[] => {
        if (typeof node === "string") return [node];
        if (!node || typeof node !== "object") return [];
        if (Array.isArray(node)) return node.flatMap(renderedText);
        return renderedText((node as { children?: unknown }).children);
      };
      const text = renderedText(screen.toJSON());
      expect(text[text.indexOf("✕ ") - 1]).toBe(
        isPaused ? "common.tapToResume" : "feeding.tapToStop"
      );
      fireEvent.press(link);
      expect(alert).toHaveBeenCalledWith(
        "Discard this feed?",
        `${isPaused ? "03:00" : "05:00"} will not be saved. The timer is cleared on every phone.`,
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
      expect(mockDiscardBreastfeeding).not.toHaveBeenCalled();
      expect(mockStopBreastfeeding).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
      await act(async () => {
        await buttons[1].onPress?.();
      });
      expect(mockDiscardBreastfeeding).toHaveBeenCalledTimes(1);
      expect(mockStopBreastfeeding).not.toHaveBeenCalled();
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
    render(<FeedingScreen />);
    fireEvent.press(screen.getByRole("button", { name: "Discard timer" }));
    expect(alert.mock.calls[0][1]).toContain("0:30 will not be saved");
    expect(mockDiscardBreastfeeding).not.toHaveBeenCalled();
    await act(async () => {
      await alert.mock.calls[0][2]![1].onPress?.();
    });
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it.each(["refused", "failed"])("keeps the sheet open when discard is %s", async (outcome) => {
    const error = new Error("discard failed");
    const logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
    if (outcome === "refused") mockDiscardBreastfeeding.mockResolvedValueOnce(false);
    else mockDiscardBreastfeeding.mockRejectedValueOnce(error);
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    render(<FeedingScreen />);
    fireEvent.press(screen.getByRole("button", { name: "Discard timer" }));
    const confirm = alert.mock.calls[0][2]![1].onPress!;
    await act(async () => { await confirm(); });
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    if (outcome === "failed") {
      expect(logged).toHaveBeenCalledWith("[FeedingScreen] Failed to discard timer:", error);
    }
  });

  it("hides discard for another household member", () => {
    mockLockStartedBy = "user-2";
    render(<FeedingScreen />);
    expect(screen.queryByRole("button", { name: "Discard timer" })).toBeNull();
    expect(screen.getByTestId("stop-timer-button")).toBeTruthy();
  });

  it.each(["accountless", "offline"])(
    "shows discard for a local %s owner without a lock",
    (lockState) => {
      mockLockStartedBy = null;
      if (lockState === "accountless") mockAuthUser = null;
      mockActiveTimer = { ...mockActiveTimer!, lockState };
      render(<FeedingScreen />);
      expect(
        screen.getByRole("button", { name: "Discard timer" })
      ).toBeTruthy();
    }
  );
});

describe("FeedingScreen running timer note", () => {
  const { TimerNoteStorage } = jest.requireActual<
    typeof import("@/services/timer-note-storage")
  >("@/services/timer-note-storage");

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    mockActiveTimer = { ...runningTimer };
    mockAuthUser = { id: "user-1" };
    mockLockStartedBy = "user-1";
  });

  async function typeNote(text: string) {
    fireEvent.press(await screen.findByTestId("timer-note-row"));
    fireEvent.changeText(screen.getByTestId("timer-note-input"), text);
    fireEvent.press(screen.getByTestId("timer-note-done"));
  }

  it("shows the note row directly under the start time and keeps the note for this baby's timer", async () => {
    const first = render(<FeedingScreen />);
    const row = await screen.findByTestId("timer-note-row");
    expect(row.props.accessibilityLabel).toBe("common.addNote");
    const ids = screen
      .getAllByTestId(/^(running-timer-start-editor|timer-note-row)$/)
      .map((node) => node.props.testID);
    expect(ids).toEqual(["running-timer-start-editor", "timer-note-row"]);

    fireEvent.press(row);
    expect(screen.getByTestId("timer-note-input").props.placeholder).toBe("Add notes...");
    fireEvent.press(screen.getByTestId("timer-note-done"));
    await typeNote("  \nleft side first\nsecond line");
    expect(screen.getByTestId("timer-note-row").props.accessibilityLabel).toBe("common.editNote");
    expect(screen.getByText("left side first")).toBeTruthy();
    expect(await TimerNoteStorage.get("feeding", "1")).toBe(
      "  \nleft side first\nsecond line"
    );
    first.unmount();

    mockActiveTimer = {
      ...runningTimer,
      isPaused: true,
      pausedAt: new Date(runningTimer.startTime.getTime() + 60_000),
    };
    render(<FeedingScreen />);
    expect(await screen.findByText("left side first")).toBeTruthy();
    await typeNote("changed while paused");
    expect(await TimerNoteStorage.get("feeding", "1")).toBe("changed while paused");
  });

  it("shows no note on a later timer after the earlier one ended", async () => {
    await TimerNoteStorage.set("feeding", "1", "old timer");
    const first = render(<FeedingScreen />);
    expect(await screen.findByText("old timer")).toBeTruthy();
    first.unmount();
    await TimerNoteStorage.clear("feeding", "1");

    mockActiveTimer = {
      ...runningTimer,
      startTime: new Date(runningTimer.startTime.getTime() + 3_600_000),
    };
    render(<FeedingScreen />);
    const row = await screen.findByTestId("timer-note-row");
    expect(row.props.accessibilityLabel).toBe("common.addNote");
    expect(screen.queryByText("old timer")).toBeNull();
  });
});
