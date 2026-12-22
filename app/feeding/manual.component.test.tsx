import Settings from "./settings";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { Alert, Platform } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { StoredFeedingEntry } from "@/services/feeding-storage";
import { formatTime } from "@/utils/time";
import ManualFeedingScreen from "./manual";

type FeedingTypeParam = "breastfeed" | "bottle" | "solids";

const mockAddFeeding = jest.fn();
const mockReplace = jest.fn();
const mockScheduleReminderAfterFeeding = jest.fn();
let mockParams: { type?: FeedingTypeParam } = {};
let mockFeedings: StoredFeedingEntry[] = [];

jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => (
      <View testID="datetime-picker" {...props} />
    ),
  };
});

jest.mock("@/contexts", () => ({
  useFeeding: () => ({ addFeeding: mockAddFeeding, feedings: mockFeedings }),
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useUnits: () => ({ volumeUnit: "ml" }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("@/hooks", () => ({
  useNotificationIntegration: () => ({
    scheduleReminderAfterFeeding: mockScheduleReminderAfterFeeding,
  }),
}));

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace }),
  useLocalSearchParams: () => mockParams,
}));

describe("ManualFeedingScreen clock-time entry", () => {
  const now = new Date("2026-08-07T10:00:00.000Z");
  const originalPlatformOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockParams = {};
    mockFeedings = [];
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    Object.defineProperty(Platform, "OS", {
      value: originalPlatformOS,
      configurable: true,
    });
  });

  function chooseStart(screen: ReturnType<typeof render>, value: Date) {
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectTime" })
    );
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, value);
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));
  }

  function renderedTexts(screen: ReturnType<typeof render>) {
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      if (typeof node === "string") texts.push(node);
      else if (Array.isArray(node)) node.forEach(walk);
      else if (node && typeof node === "object") {
        walk((node as { children?: unknown }).children ?? []);
      }
    };
    walk(screen.toJSON());
    return texts;
  }

  const saveButton = (screen: ReturnType<typeof render>) =>
    screen.getByRole("button", { name: "feeding.logManualBreastfeeding" });

  const bothAtOnceSwitch = (screen: ReturnType<typeof render>) =>
    screen.getByTestId("both-sides-at-once-switch");

  function setBothAtOnce(screen: ReturnType<typeof render>, value: boolean) {
    fireEvent(bothAtOnceSwitch(screen), "valueChange", value);
  }

  function typeSides(screen: ReturnType<typeof render>, left: string, right: string) {
    fireEvent.changeText(screen.getByLabelText("feeding.left"), left);
    fireEvent.changeText(screen.getByLabelText("feeding.right"), right);
  }

  const durationReadout = (screen: ReturnType<typeof render>) =>
    screen.getByTestId("duration-minutes-value").props.accessibilityLabel;

  it("shows the saved feeding amounts for the current unit", async () => {
    await AsyncStorage.setItem("@quick_amounts/feeding/ml", JSON.stringify([10, 20, 40, 80, 100, 150]));
    mockParams = { type: "bottle" };
    const ui = render(<ManualFeedingScreen />);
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
    await AsyncStorage.removeItem("@quick_amounts/feeding/ml");
  }, 60_000);

  it("offers Start, a read-only Duration, blank minutes per side and the both-sides-at-once switch", () => {
    const screen = render(<ManualFeedingScreen />);

    expect(durationReadout(screen)).toBe("feeding.duration: 0 common.min");
    expect(screen.queryByTestId("duration-minutes-input")).toBeNull();
    expect(screen.getByLabelText("feeding.left").props.value).toBe("");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("");
    expect(bothAtOnceSwitch(screen).props.value).toBe(false);
    expect(screen.queryByRole("button", { name: "feeding.leftSide" })).toBeNull();
    expect(screen.queryByRole("button", { name: "feeding.rightSide" })).toBeNull();
    expect(screen.queryByRole("button", { name: "feeding.bothSides" })).toBeNull();
    expect(screen.queryByText(/Paused/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "feeding.endTime feeding.selectTime" })
    ).toBeNull();

    const texts = renderedTexts(screen);
    const order = [
      "feeding.startTime",
      "feeding.duration",
      "Minutes per side",
      "feeding.left",
      "feeding.right",
      "feeding.bothSidesAtOnce",
    ].map((text) => texts.indexOf(text));
    expect(order).not.toContain(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("shows no ends line, even once Duration is set", () => {
    const screen = render(<ManualFeedingScreen />);
    typeSides(screen, "10", "5");

    expect(screen.queryByText(/^ends /)).toBeNull();
    expect(screen.queryByText(`ends ${formatTime(now, "24h")}`)).toBeNull();
    expect(screen.queryByText("feeding.endsAt")).toBeNull();
  });

  it("shows no Duration message and keeps Save disabled on open, then enables it at one minute", () => {
    const screen = render(<ManualFeedingScreen />);

    expect(screen.queryByText(/^validation\./)).toBeNull();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });
    fireEvent.press(saveButton(screen));
    expect(mockAddFeeding).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "1");
    expect(durationReadout(screen)).toBe("feeding.duration: 1 common.min");
    expect(screen.queryByText(/^validation\./)).toBeNull();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: false });
  });

  it("logs Left 10 and Right 5 as a 15-minute feed on the longer side", async () => {
    const screen = render(<ManualFeedingScreen />);

    typeSides(screen, "10", "5");
    expect(durationReadout(screen)).toBe("feeding.duration: 15 common.min");
    chooseStart(screen, new Date("2026-08-07T09:45:00.000Z"));
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(mockAddFeeding).toHaveBeenCalledTimes(1));
    expect(mockAddFeeding).toHaveBeenCalledWith({
      babyId: "baby-1",
      type: "breast",
      side: "left",
      startedAt: new Date("2026-08-07T09:45:00.000Z"),
      endedAt: now,
      durationSeconds: 900,
      leftDurationSeconds: 600,
      rightDurationSeconds: 300,
      notes: undefined,
    });
  });

  it.each([
    ["only Left", "15", "", "left", 900, undefined],
    ["only Right", "", "15", "right", undefined, 900],
    ["a longer Right", "5", "10", "right", 300, 600],
    ["tied sides", "7", "7", "left", 420, 420],
  ])("saves the side from %s", async (_case, left, right, side, leftSeconds, rightSeconds) => {
    const screen = render(<ManualFeedingScreen />);

    typeSides(screen, left, right);
    chooseStart(screen, new Date("2026-08-07T09:45:00.000Z"));
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(mockAddFeeding).toHaveBeenCalledTimes(1));
    const payload = mockAddFeeding.mock.calls[0][0];
    expect(payload.side).toBe(side);
    expect(payload.leftDurationSeconds).toBe(leftSeconds);
    expect(payload.rightDurationSeconds).toBe(rightSeconds);
    expect(payload.durationSeconds).toBe((leftSeconds ?? 0) + (rightSeconds ?? 0));
  });

  it("logs both sides at once with the typed Duration on each side", async () => {
    const screen = render(<ManualFeedingScreen />);

    setBothAtOnce(screen, true);
    expect(screen.queryByText("Minutes per side")).toBeNull();
    expect(screen.queryByLabelText("feeding.left")).toBeNull();
    expect(screen.queryByLabelText("feeding.right")).toBeNull();
    expect(screen.queryByTestId("duration-minutes-value")).toBeNull();
    fireEvent.changeText(screen.getByLabelText("feeding.duration"), "15");
    chooseStart(screen, new Date("2026-08-07T09:45:00.000Z"));
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(mockAddFeeding).toHaveBeenCalledTimes(1));
    expect(mockAddFeeding).toHaveBeenCalledWith({
      babyId: "baby-1",
      type: "breast",
      side: "both",
      startedAt: new Date("2026-08-07T09:45:00.000Z"),
      endedAt: now,
      durationSeconds: 900,
      leftDurationSeconds: 900,
      rightDurationSeconds: 900,
      notes: undefined,
    });
  });

  it("keeps the total when flipping both sides at once on and off", () => {
    const screen = render(<ManualFeedingScreen />);

    typeSides(screen, "10", "5");
    setBothAtOnce(screen, true);
    expect(bothAtOnceSwitch(screen).props.value).toBe(true);
    expect(screen.getByLabelText("feeding.duration").props.value).toBe("15");

    fireEvent.changeText(screen.getByLabelText("feeding.duration"), "20");
    setBothAtOnce(screen, false);
    expect(bothAtOnceSwitch(screen).props.value).toBe(false);
    expect(screen.getByLabelText("feeding.left").props.value).toBe("20");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("");
    expect(durationReadout(screen)).toBe("feeding.duration: 20 common.min");
  });

  it("cancels an overlapping breast feed without writing", async () => {
    mockFeedings = [
      {
        id: "feeding-existing",
        babyId: "baby-1",
        type: "breast",
        side: "left",
        startedAt: "2026-08-07T08:30:00.000Z",
        endedAt: "2026-08-07T09:45:00.000Z",
        durationSeconds: 4500,
        createdAt: "2026-08-07T08:30:00.000Z",
        updatedAt: "2026-08-07T09:45:00.000Z",
      },
    ];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<ManualFeedingScreen />);
    fireEvent.changeText(screen.getByLabelText("feeding.left"), "1");
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectTime" })
    );
    fireEvent(
      screen.getByTestId("datetime-picker"),
      "change",
      {},
      new Date("2026-08-07T09:30:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));
    fireEvent.press(screen.getByRole("button", { name: "feeding.logManualBreastfeeding" }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertSpy.mock.calls[0][0]).toBe("duplicateDetection.feedingOverlapTitle");
    await act(async () => alertSpy.mock.calls[0][2]?.[0]?.onPress?.());

    expect(mockAddFeeding).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("continues through an overlap warning and keeps the existing breast feed", async () => {
    const existing: StoredFeedingEntry = {
      id: "feeding-existing",
      babyId: "baby-1",
      type: "breast",
      side: "left",
      startedAt: "2026-08-07T08:30:00.000Z",
      endedAt: "2026-08-07T09:45:00.000Z",
      durationSeconds: 4500,
      createdAt: "2026-08-07T08:30:00.000Z",
      updatedAt: "2026-08-07T09:45:00.000Z",
    };
    mockFeedings = [existing];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<ManualFeedingScreen />);
    fireEvent.changeText(screen.getByLabelText("feeding.left"), "30");
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectTime" })
    );
    fireEvent(
      screen.getByTestId("datetime-picker"),
      "change",
      {},
      new Date("2026-08-07T09:30:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));
    fireEvent.press(screen.getByRole("button", { name: "feeding.logManualBreastfeeding" }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    await act(async () => alertSpy.mock.calls[0][2]?.[1]?.onPress?.());

    await waitFor(() => expect(mockAddFeeding).toHaveBeenCalledTimes(1));
    expect(mockAddFeeding).toHaveBeenCalledWith({
      babyId: "baby-1",
      type: "breast",
      side: "left",
      startedAt: new Date("2026-08-07T09:30:00.000Z"),
      endedAt: now,
      durationSeconds: 1800,
      leftDurationSeconds: 1800,
      rightDurationSeconds: undefined,
      notes: undefined,
    });
  });

  it("bounds Start so the derived End stays in the past and rejects side totals outside one minute to two hours", () => {
    const screen = render(<ManualFeedingScreen />);

    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectDate" })
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-07T09:59:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "30");
    jest.setSystemTime(new Date("2026-08-07T10:05:00.000Z"));
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectDate" })
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-07T09:35:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));

    expect(screen.getByText("validation.endTimeNotInFuture")).toBeTruthy();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });

    chooseStart(screen, new Date("2026-08-07T08:00:00.000Z"));
    for (const [left, right, message] of [
      ["100", "21", "validation.durationTooLong2h"],
      ["0", "0", "validation.durationMinimum1m"],
    ]) {
      typeSides(screen, left, right);
      expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });
      expect(screen.getByText(message)).toBeTruthy();
    }
    fireEvent.press(saveButton(screen));
    expect(mockAddFeeding).not.toHaveBeenCalled();

    typeSides(screen, "100", "20");
    expect(screen.queryByText(/^validation\./)).toBeNull();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: false });
  });

  it("rejects a both-at-once Duration outside one minute to two hours", () => {
    const screen = render(<ManualFeedingScreen />);
    setBothAtOnce(screen, true);
    chooseStart(screen, new Date("2026-08-07T07:00:00.000Z"));

    for (const [minutes, message] of [
      ["121", "validation.durationTooLong2h"],
      ["0", "validation.durationMinimum1m"],
    ]) {
      fireEvent.changeText(screen.getByLabelText("feeding.duration"), minutes);
      expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });
      expect(screen.getByText(message)).toBeTruthy();
    }
    fireEvent.changeText(screen.getByLabelText("feeding.duration"), "");
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });
    fireEvent.press(saveButton(screen));
    expect(mockAddFeeding).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByLabelText("feeding.duration"), "120");
    expect(screen.queryByText(/^validation\./)).toBeNull();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: false });
  });

  it("limits side minutes and the both-at-once Duration to three digits", () => {
    const screen = render(<ManualFeedingScreen />);

    for (const label of ["feeding.left", "feeding.right"]) {
      expect(screen.getByLabelText(label).props.maxLength).toBe(3);
    }
    setBothAtOnce(screen, true);
    expect(screen.getByLabelText("feeding.duration").props.maxLength).toBe(3);
  });

  it("caps a past solid food name at the 100 characters the server stores", () => {
    mockParams = { type: "solids" };
    const screen = render(<ManualFeedingScreen />);

    expect(screen.getByLabelText("feeding.foodPlaceholder").props.maxLength).toBe(100);
  });

  it.each([
    ["bottle" as const, "feeding.formula", "feeding.enterAmount", "120"],
    ["solids" as const, null, "feeding.foodPlaceholder", "banana"],
  ])("keeps %s as a moment record with no End Time", async (type, choice, input, value) => {
    mockParams = { type };
    const screen = render(<ManualFeedingScreen />);

    expect(screen.queryByText("feeding.endTime")).toBeNull();
    expect(screen.getByRole("button", { name: "feeding.selectDate" })).toBeTruthy();
    if (choice) fireEvent.press(screen.getByRole("button", { name: choice }));
    fireEvent.changeText(screen.getByLabelText(input), value);
    fireEvent.press(
      screen.getByRole("button", {
        name:
          type === "bottle"
            ? "feeding.logManualBottleFeeding"
            : "feeding.logSolidFeeding",
      })
    );

    await waitFor(() => expect(mockAddFeeding).toHaveBeenCalledTimes(1));
    expect(mockAddFeeding.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        babyId: "baby-1",
        type: type === "solids" ? "solid" : "bottle",
        startedAt: now,
      })
    );
    expect(mockAddFeeding.mock.calls[0][0]).not.toHaveProperty("endedAt");
    expect(mockAddFeeding.mock.calls[0][0]).not.toHaveProperty("durationSeconds");
  });

  it("runs the proximity warning for a bottle moment", async () => {
    mockParams = { type: "bottle" };
    mockFeedings = [
      {
        id: "bottle-existing",
        babyId: "baby-1",
        type: "bottle",
        amountMl: 120,
        startedAt: "2026-08-07T09:55:00.000Z",
        createdAt: "2026-08-07T09:55:00.000Z",
        updatedAt: "2026-08-07T09:55:00.000Z",
      },
    ];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<ManualFeedingScreen />);
    fireEvent.press(screen.getByRole("button", { name: "feeding.formula" }));
    fireEvent.changeText(screen.getByLabelText("feeding.enterAmount"), "120");
    fireEvent.press(screen.getByRole("button", { name: "feeding.logManualBottleFeeding" }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertSpy.mock.calls[0][0]).toBe("duplicateDetection.title");
    await act(async () => alertSpy.mock.calls[0][2]?.[0]?.onPress?.());
    expect(mockAddFeeding).not.toHaveBeenCalled();
  });

  it("clamps an Android date merge that would move a moment into the future", () => {
    Object.defineProperty(Platform, "OS", {
      value: "android",
      configurable: true,
    });
    mockParams = { type: "bottle" };
    const screen = render(<ManualFeedingScreen />);
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const lateTime = new Date(now);
    lateTime.setHours(23, 0, 0, 0);

    fireEvent.press(screen.getByRole("button", { name: "feeding.selectDate" }));
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, yesterday);
    fireEvent.press(screen.getByRole("button", { name: "feeding.selectTime" }));
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, lateTime);
    fireEvent.press(screen.getByRole("button", { name: "feeding.selectDate" }));
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, now);
    fireEvent.press(screen.getByRole("button", { name: "feeding.selectTime" }));

    expect(screen.getByTestId("datetime-picker").props.value).toEqual(now);
  });

  it("clears stale seconds and milliseconds after an Android time edit", async () => {
    Object.defineProperty(Platform, "OS", {
      value: "android",
      configurable: true,
    });
    const mountTime = new Date("2026-08-07T10:00:37.412Z");
    jest.setSystemTime(mountTime);
    mockParams = { type: "bottle" };
    const screen = render(<ManualFeedingScreen />);
    const selectedTime = new Date(mountTime.getTime() - 20 * 60 * 1000);
    selectedTime.setSeconds(0, 0);

    fireEvent.press(screen.getByRole("button", { name: "feeding.selectTime" }));
    fireEvent(
      screen.getByTestId("datetime-picker"),
      "change",
      {},
      selectedTime
    );
    fireEvent.press(screen.getByRole("button", { name: "feeding.formula" }));
    fireEvent.changeText(screen.getByLabelText("feeding.enterAmount"), "120");
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.logManualBottleFeeding" })
    );

    await waitFor(() => expect(mockAddFeeding).toHaveBeenCalledTimes(1));
    expect(mockAddFeeding.mock.calls[0][0].startedAt).toEqual(selectedTime);
  });

  it("keeps an open Android Start picker stable across unrelated rerenders", () => {
    Object.defineProperty(Platform, "OS", {
      value: "android",
      configurable: true,
    });
    const screen = render(<ManualFeedingScreen />);
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectDate" })
    );
    const initialOnChange = screen.getByTestId("datetime-picker").props.onChange;

    fireEvent.changeText(
      screen.getByPlaceholderText("feeding.notesPlaceholder"),
      "unrelated rerender"
    );

    expect(screen.getByTestId("datetime-picker").props.onChange).toBe(initialOnChange);
  });
});
