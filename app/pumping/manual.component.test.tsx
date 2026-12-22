import Settings from "./settings";
import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { StoredPumpingEntry } from "@/services/pumping-storage";
import type { StoredFeedingEntry } from "@/services/feeding-storage";
import type { BreastSide } from "@/constants/activities";
import ManualPumpingScreen from "./manual";

const mockAddPumping = jest.fn();
const mockReplace = jest.fn();
let mockPumpings: StoredPumpingEntry[] = [];
let mockFeedings: StoredFeedingEntry[] = [];
let mockLastSide: BreastSide | null = null;

jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => (
      <View testID="datetime-picker" {...props} />
    ),
  };
});

jest.mock("@/contexts/pumping-context", () => ({
  usePumping: () => ({
    addPumping: mockAddPumping,
    pumpings: mockPumpings,
    getLastSide: () => mockLastSide,
  }),
}));

jest.mock("@/contexts", () => ({
  useFeeding: () => ({ feedings: mockFeedings }),
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useUnits: () => ({ volumeUnit: "ml" }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace }),
  useLocalSearchParams: () => ({}),
}));

describe("ManualPumpingScreen duration and minutes per side", () => {
  const now = new Date("2026-08-07T10:00:00.000Z");

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockPumpings = [];
    mockFeedings = [];
    mockLastSide = null;
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  type Screen = ReturnType<typeof render>;

  function chooseStart(screen: Screen, value: Date) {
    fireEvent.press(
      screen.getByRole("button", { name: "pumping.startTime feeding.selectTime" })
    );
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, value);
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));
  }

  function renderedTexts(screen: Screen) {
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

  const saveButton = (screen: Screen) =>
    screen.getByRole("button", { name: "pumping.logManualPumping" });

  const switchFor = (screen: Screen) =>
    screen.getByTestId("both-sides-at-once-switch");

  function flipBothSidesAtOnce(screen: Screen) {
    fireEvent(switchFor(screen), "valueChange", !switchFor(screen).props.value);
  }

  function enterThirtyMinutesEndingNow(screen: Screen, volume = "120") {
    flipBothSidesAtOnce(screen);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), volume);
    fireEvent.changeText(screen.getByLabelText("pumping.duration (common.optional)"), "30");
    chooseStart(screen, new Date("2026-08-07T09:30:00.000Z"));
  }

  function expectInOrder(screen: Screen, labels: string[]) {
    const texts = renderedTexts(screen);
    const order = labels.map((text) => texts.indexOf(text));
    expect(order).not.toContain(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  }

  it.each([false, true])("logs an amount at now with no times in simultaneous mode %s", async (atOnce) => {
    const screen = render(<ManualPumpingScreen />);
    if (atOnce) flipBothSidesAtOnce(screen);
    chooseStart(screen, now);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "90");
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(mockAddPumping).toHaveBeenCalledTimes(1));
    const [entry] = mockAddPumping.mock.calls[0];
    expect(entry).toMatchObject({ side: "both", startedAt: now, volumeMl: 90 });
    for (const key of ["endedAt", "durationSeconds", "leftDurationSeconds", "rightDurationSeconds"]) {
      expect(entry[key]).toBeUndefined();
    }
  });

  it("shows the saved pumping amounts for the current unit", async () => {
    await AsyncStorage.setItem("@quick_amounts/pumping/ml", JSON.stringify([10, 20, 40, 80, 100, 150]));
    const ui = render(<ManualPumpingScreen />);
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
    await AsyncStorage.removeItem("@quick_amounts/pumping/ml");
  }, 60_000);

  it("starts with blank separate sides and a Duration worked out from them", () => {
    const screen = render(<ManualPumpingScreen />);

    expect(switchFor(screen).props.value).toBe(false);
    expect(screen.getByLabelText("feeding.left").props.value).toBe("");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("");
    expect(screen.queryByLabelText("pumping.duration (common.optional)")).toBeNull();
    expect(screen.getByTestId("duration-minutes-value").props.accessibilityLabel).toBe(
      "pumping.duration (common.optional): common.notSet"
    );
    expect(screen.queryByText("pumping.side")).toBeNull();
    expect(screen.queryByText(/ends/)).toBeNull();
    expect(screen.queryByText(/Paused/)).toBeNull();
    expect(screen.queryByText(/^validation\./)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "pumping.endTime feeding.selectTime" })
    ).toBeNull();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });
    expectInOrder(screen, [
      "pumping.startTime",
      "pumping.duration (common.optional)",
      "Minutes per side",
      "feeding.left",
      "feeding.right",
      "feeding.bothSidesAtOnce",
      "pumping.amount",
    ]);
  });

  it("restores the last saved switch position across visits and ignores an unsaved switch", async () => {
    const first = render(<ManualPumpingScreen />);
    enterThirtyMinutesEndingNow(first);
    fireEvent.press(saveButton(first));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    first.unmount();

    const second = render(<ManualPumpingScreen />);
    // The first frame already shows the saved position.
    expect(switchFor(second).props.value).toBe(true);
    await waitFor(() => expect(switchFor(second).props.value).toBe(true));
    flipBothSidesAtOnce(second);
    second.unmount();
    const third = render(<ManualPumpingScreen />);
    await waitFor(() => expect(switchFor(third).props.value).toBe(true));
  });

  it("does not pick a side from the last session", () => {
    mockLastSide = "left";
    const screen = render(<ManualPumpingScreen />);

    expect(switchFor(screen).props.value).toBe(false);
    expect(screen.getByLabelText("feeding.left").props.value).toBe("");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("");
  });

  it("logs both sides at once from Duration once the session ends by now", async () => {
    const screen = render(<ManualPumpingScreen />);
    flipBothSidesAtOnce(screen);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "120");
    fireEvent.changeText(screen.getByLabelText("pumping.duration (common.optional)"), "15");

    expect(screen.getByText("validation.endTimeNotInFuture")).toBeTruthy();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });

    chooseStart(screen, new Date("2026-08-07T09:45:00.000Z"));
    expect(screen.queryByText(/^validation\./)).toBeNull();
    expect(screen.queryByText(/ends/)).toBeNull();
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(mockAddPumping).toHaveBeenCalledTimes(1));
    expect(mockAddPumping).toHaveBeenCalledWith({
      babyId: "baby-1",
      side: "both",
      startedAt: new Date("2026-08-07T09:45:00.000Z"),
      endedAt: now,
      durationSeconds: 900,
      leftDurationSeconds: 900,
      rightDurationSeconds: 900,
      volumeMl: 120,
      notes: undefined,
    });
  });

  it("logs only Right as a right session with a blank Left", async () => {
    const screen = render(<ManualPumpingScreen />);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "120");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "12");
    expect(screen.getByTestId("duration-minutes-value").props.accessibilityLabel).toBe(
      "pumping.duration (common.optional): 12 common.min"
    );
    chooseStart(screen, new Date("2026-08-07T09:48:00.000Z"));
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(mockAddPumping).toHaveBeenCalledTimes(1));
    expect(mockAddPumping).toHaveBeenCalledWith({
      babyId: "baby-1",
      side: "right",
      startedAt: new Date("2026-08-07T09:48:00.000Z"),
      endedAt: now,
      durationSeconds: 720,
      leftDurationSeconds: undefined,
      rightDurationSeconds: 720,
      volumeMl: 120,
      notes: undefined,
    });
  });

  it("adds Left and Right into Duration and logs the longer side", async () => {
    const screen = render(<ManualPumpingScreen />);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "120");
    fireEvent.changeText(screen.getByLabelText("feeding.left"), "10");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "5");
    expect(screen.getByTestId("duration-minutes-value").props.accessibilityLabel).toBe(
      "pumping.duration (common.optional): 15 common.min"
    );
    chooseStart(screen, new Date("2026-08-07T09:45:00.000Z"));
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(mockAddPumping).toHaveBeenCalledTimes(1));
    expect(mockAddPumping).toHaveBeenCalledWith(
      expect.objectContaining({
        side: "left",
        startedAt: new Date("2026-08-07T09:45:00.000Z"),
        endedAt: now,
        durationSeconds: 900,
        leftDurationSeconds: 600,
        rightDurationSeconds: 300,
      })
    );
  });

  it("logs Left when both sides ran equally long", async () => {
    const screen = render(<ManualPumpingScreen />);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "120");
    fireEvent.changeText(screen.getByLabelText("feeding.left"), "5");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "5");
    chooseStart(screen, new Date("2026-08-07T09:50:00.000Z"));
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(mockAddPumping).toHaveBeenCalledTimes(1));
    expect(mockAddPumping).toHaveBeenCalledWith(
      expect.objectContaining({ side: "left", durationSeconds: 600 })
    );
  });

  it("keeps the total when flipping between both sides at once and separate sides", () => {
    const screen = render(<ManualPumpingScreen />);
    flipBothSidesAtOnce(screen);
    fireEvent.changeText(screen.getByLabelText("pumping.duration (common.optional)"), "20");

    flipBothSidesAtOnce(screen);
    expect(switchFor(screen).props.value).toBe(false);
    expect(screen.getByLabelText("feeding.left").props.value).toBe("20");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("");
    expect(screen.getByTestId("duration-minutes-value").props.accessibilityLabel).toBe(
      "pumping.duration (common.optional): 20 common.min"
    );

    fireEvent.changeText(screen.getByLabelText("feeding.right"), "5");
    flipBothSidesAtOnce(screen);
    expect(switchFor(screen).props.value).toBe(true);
    expect(screen.queryByLabelText("feeding.left")).toBeNull();
    expect(screen.getByLabelText("pumping.duration (common.optional)").props.value).toBe("25");
  });

  it("limits Duration and side fields to three digits", () => {
    const screen = render(<ManualPumpingScreen />);
    for (const label of ["feeding.left", "feeding.right"]) {
      expect(screen.getByLabelText(label).props.maxLength).toBe(3);
    }

    flipBothSidesAtOnce(screen);
    expect(screen.getByLabelText("pumping.duration (common.optional)").props.maxLength).toBe(3);
  });

  it("rejects a Duration under one minute or over one hour", () => {
    const screen = render(<ManualPumpingScreen />);
    flipBothSidesAtOnce(screen);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "120");

    fireEvent.changeText(screen.getByLabelText("pumping.duration (common.optional)"), "61");
    expect(screen.getByText("validation.durationTooLong1h")).toBeTruthy();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });

    fireEvent.changeText(screen.getByLabelText("pumping.duration (common.optional)"), "0");
    expect(screen.getByText("validation.durationMinimum1m")).toBeTruthy();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });
  });

  it("rejects separate sides that add up to over one hour", () => {
    const screen = render(<ManualPumpingScreen />);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "120");
    fireEvent.changeText(screen.getByLabelText("feeding.left"), "40");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "21");

    expect(screen.getByText("validation.durationTooLong1h")).toBeTruthy();
    expect(saveButton(screen).props.accessibilityState).toEqual({ disabled: true });
  });

  it("bounds Start so the session ends by now, refreshing the ceiling", () => {
    const screen = render(<ManualPumpingScreen />);
    flipBothSidesAtOnce(screen);
    fireEvent.changeText(screen.getByLabelText("pumping.duration (common.optional)"), "30");
    jest.setSystemTime(new Date("2026-08-07T10:05:00.000Z"));

    fireEvent.press(
      screen.getByRole("button", { name: "pumping.startTime feeding.selectDate" })
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-07T09:35:00.000Z")
    );
  });

  it("rejects a volume over 1,000 ml without writing", async () => {
    const screen = render(<ManualPumpingScreen />);
    enterThirtyMinutesEndingNow(screen, "1001");
    fireEvent.press(saveButton(screen));

    expect(await screen.findByText("validation.volumeTooLarge1000ml")).toBeTruthy();
    expect(mockAddPumping).not.toHaveBeenCalled();
  });

  describe("with an overlapping pumping session", () => {
    const existing: StoredPumpingEntry = {
      id: "pumping-existing",
      babyId: "baby-1",
      side: "both",
      startedAt: "2026-08-07T08:30:00.000Z",
      endedAt: "2026-08-07T09:45:00.000Z",
      durationSeconds: 4500,
      createdAt: "2026-08-07T08:30:00.000Z",
      updatedAt: "2026-08-07T09:45:00.000Z",
    };

    beforeEach(() => {
      mockPumpings = [existing];
    });

    it("cancels without writing", async () => {
      const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      const screen = render(<ManualPumpingScreen />);
      enterThirtyMinutesEndingNow(screen);
      fireEvent.press(saveButton(screen));

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      expect(alertSpy.mock.calls[0][0]).toBe("duplicateDetection.pumpingOverlapTitle");
      await act(async () => alertSpy.mock.calls[0][2]?.[0]?.onPress?.());
      expect(mockAddPumping).not.toHaveBeenCalled();
    });

    it("continues through the warning and keeps the existing record", async () => {
      const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      const screen = render(<ManualPumpingScreen />);
      enterThirtyMinutesEndingNow(screen);
      fireEvent.press(saveButton(screen));

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      await act(async () => alertSpy.mock.calls[0][2]?.[1]?.onPress?.());
      await waitFor(() => expect(mockAddPumping).toHaveBeenCalledTimes(1));
      expect(mockAddPumping).toHaveBeenCalledWith(
        expect.objectContaining({
          startedAt: new Date("2026-08-07T09:30:00.000Z"),
          endedAt: now,
          durationSeconds: 1800,
        })
      );
    });
  });

  it("uses the pumping proximity result instead of an overlapping feeding", async () => {
    mockPumpings = [
      {
        id: "pumping-existing",
        babyId: "baby-1",
        side: "both",
        startedAt: "2026-08-07T09:55:00.000Z",
        durationSeconds: 0,
        createdAt: "2026-08-07T09:55:00.000Z",
        updatedAt: "2026-08-07T09:55:00.000Z",
      },
    ];
    mockFeedings = [
      {
        id: "feeding-existing",
        babyId: "baby-1",
        type: "breast",
        side: "left",
        startedAt: "2026-08-07T09:30:00.000Z",
        endedAt: "2026-08-07T10:00:00.000Z",
        createdAt: "2026-08-07T09:30:00.000Z",
        updatedAt: "2026-08-07T10:00:00.000Z",
      },
    ];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<ManualPumpingScreen />);
    flipBothSidesAtOnce(screen);
    fireEvent.changeText(screen.getByLabelText("pumping.enterVolume"), "120");
    fireEvent.changeText(screen.getByLabelText("pumping.duration (common.optional)"), "1");
    fireEvent.press(saveButton(screen));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertSpy.mock.calls[0][0]).toBe("duplicateDetection.title");
    await act(async () => alertSpy.mock.calls[0][2]?.[1]?.onPress?.());
    await waitFor(() => expect(mockAddPumping).toHaveBeenCalledTimes(1));
  });
});
