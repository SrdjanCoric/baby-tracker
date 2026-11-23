import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { StoredSleepEntry } from "@/services/sleep-storage";
import ManualSleepScreen from "./manual";

const mockAddSleep = jest.fn();
const mockReplace = jest.fn();
const mockLoadSleepRange = jest.fn();
const mockGetAllSleeps = jest.fn();
const mockMarkActivitySaved = jest.fn();
let mockSleeps: StoredSleepEntry[] = [];
let mockWakeWindowConfig = { dayStartHour: 6, dayEndHour: 19 };
let mockParams: { onboardingActivity?: string } = {};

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
  useSleep: () => ({
    addSleep: mockAddSleep,
    sleeps: mockSleeps,
    wakeWindowConfig: mockWakeWindowConfig,
    loadSleepRange: mockLoadSleepRange,
  }),
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace }),
  useLocalSearchParams: () => mockParams,
}));

jest.mock("@/contexts/time-format-context", () => ({
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("@/services/sleep-storage", () => ({
  SleepStorageService: { getAllSleeps: (...args: unknown[]) => mockGetAllSleeps(...args) },
}));

jest.mock("@/services/new-owner-onboarding-storage", () => ({
  NewOwnerOnboardingStorageService: {
    markActivitySaved: (...args: unknown[]) => mockMarkActivitySaved(...args),
  },
}));

describe("ManualSleepScreen clock-time entry", () => {
  const now = new Date("2026-08-06T10:00:00.000Z");

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockWakeWindowConfig = { dayStartHour: 6, dayEndHour: 19 };
    mockParams = {};
    mockGetAllSleeps.mockImplementation(async () => mockSleeps);
    mockSleeps = [
      {
        id: "existing-sleep",
        babyId: "baby-1",
        type: "nap",
        startedAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
        endedAt: now.toISOString(),
        durationSeconds: 30 * 60,
        createdAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
        updatedAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
      },
    ];
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function chooseStart(screen: ReturnType<typeof render>, value: Date) {
    fireEvent.press(
      screen.getByRole("button", { name: "sleep.startTime feeding.selectDate" })
    );
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, value);
  }

  it("opens both End Time pickers on a fresh form", () => {
    const screen = render(<ManualSleepScreen />);

    fireEvent.press(
      screen.getByRole("button", { name: "sleep.endTime feeding.selectDate" })
    );
    expect(screen.getByTestId("datetime-picker").props.mode).toBe("datetime");
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));

    fireEvent.press(
      screen.getByRole("button", { name: "sleep.endTime feeding.selectTime" })
    );
    expect(screen.getByTestId("datetime-picker").props.mode).toBe("datetime");
  });

  it("refreshes the End Time ceiling when the picker opens later", () => {
    const screen = render(<ManualSleepScreen />);
    jest.setSystemTime(new Date(now.getTime() + 5 * 60 * 1000));

    fireEvent.press(
      screen.getByRole("button", { name: "sleep.endTime feeding.selectTime" })
    );

    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date(now.getTime() + 5 * 60 * 1000)
    );
  });

  it("derives a read-only duration from bounded start and end times", () => {
    const screen = render(<ManualSleepScreen />);
    const save = screen.getByRole("button", { name: "sleep.logManualSleep" });

    expect(save.props.accessibilityState).toEqual({ disabled: false });
    expect(screen.queryByRole("textbox", { name: "sleep.durationPlaceholder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "60" })).toBeNull();

    fireEvent.press(
      screen.getByRole("button", { name: "sleep.startTime feeding.selectDate" })
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date(now.getTime() - 60 * 1000)
    );
    fireEvent(
      screen.getByTestId("datetime-picker"),
      "change",
      {},
      new Date(now.getTime() - 60 * 60 * 1000)
    );

    expect(screen.getByText("1h")).toBeTruthy();
    expect(save.props.accessibilityState).toEqual({ disabled: false });

    fireEvent.press(
      screen.getByRole("button", { name: "sleep.endTime feeding.selectTime" })
    );
    expect(screen.getByTestId("datetime-picker").props).toEqual(
      expect.objectContaining({
        minimumDate: new Date(now.getTime() - 59 * 60 * 1000),
        maximumDate: now,
      })
    );
  });

  it("caps the end picker and save gate at twenty-four hours", () => {
    const screen = render(<ManualSleepScreen />);
    const start = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    chooseStart(screen, start);

    expect(
      screen.getByRole("button", { name: "sleep.logManualSleep" }).props
        .accessibilityState
    ).toEqual({ disabled: true });
    fireEvent.press(
      screen.getByRole("button", { name: "sleep.endTime feeding.selectDate" })
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date(start.getTime() + 24 * 60 * 60 * 1000)
    );
    fireEvent.press(screen.getByRole("button", { name: "sleep.logManualSleep" }));
    expect(mockAddSleep).not.toHaveBeenCalled();
  });

  it("does not save when the caregiver cancels an overlapping sleep", async () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<ManualSleepScreen />);
    chooseStart(screen, new Date(now.getTime() - 60 * 60 * 1000));
    fireEvent.press(screen.getByLabelText("sleep.logManualSleep"));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    const buttons = alertSpy.mock.calls[0][2];
    await act(async () => {
      buttons?.[0]?.onPress?.();
    });

    expect(mockAddSleep).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("keeps both records and saves the derived interval once when the caregiver continues", async () => {
    const existingBefore = { ...mockSleeps[0] };
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<ManualSleepScreen />);
    const start = new Date(now.getTime() - 60 * 60 * 1000);
    chooseStart(screen, start);
    fireEvent.press(screen.getByLabelText("sleep.logManualSleep"));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertSpy.mock.calls[0][0]).toBe("duplicateDetection.sleepOverlapTitle");
    const buttons = alertSpy.mock.calls[0][2];

    await act(async () => {
      buttons?.[1]?.onPress?.();
    });

    await waitFor(() => expect(mockAddSleep).toHaveBeenCalledTimes(1));
    expect(mockAddSleep).toHaveBeenCalledWith(
      expect.objectContaining({
        babyId: "baby-1",
        startedAt: start,
        endedAt: now,
        durationSeconds: 3600,
      })
    );
    expect(mockSleeps).toEqual([existingBefore]);
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
  });

  it("does not treat an in-progress timer as a completed manual-sleep overlap", async () => {
    mockSleeps = [{ ...mockSleeps[0], endedAt: undefined }];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<ManualSleepScreen />);
    chooseStart(screen, new Date(now.getTime() - 60 * 60 * 1000));
    fireEvent.press(screen.getByLabelText("sleep.logManualSleep"));

    await waitFor(() => expect(mockAddSleep).toHaveBeenCalledTimes(1));
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

describe("ManualSleepScreen morning question", () => {
  const at = (hour: number, minute = 0, day = 6) => new Date(2026, 7, day, hour, minute);
  const firstNap = (start: Date, end: Date): StoredSleepEntry => ({
    id: `first-nap-${start.toISOString()}`,
    babyId: "baby-1",
    type: "nap",
    startedAt: start.toISOString(),
    endedAt: end.toISOString(),
    durationSeconds: (end.getTime() - start.getTime()) / 1000,
    createdAt: start.toISOString(),
    updatedAt: start.toISOString(),
    morningClassification: "confirmed_first_nap",
    morningClassificationVersion: 1,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(at(12));
    mockWakeWindowConfig = { dayStartHour: 7, dayEndHour: 20 };
    mockParams = {};
    mockSleeps = [];
    mockGetAllSleeps.mockImplementation(async () => mockSleeps);
    mockLoadSleepRange.mockResolvedValue(undefined);
    mockAddSleep.mockResolvedValue({});
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function choose(screen: ReturnType<typeof render>, field: "startTime" | "endTime", value: Date) {
    fireEvent.press(
      screen.getByRole("button", { name: `sleep.${field} feeding.selectDate` })
    );
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, value);
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));
  }

  async function logSleep(start: Date, end: Date) {
    const screen = render(<ManualSleepScreen />);
    choose(screen, "startTime", start);
    choose(screen, "endTime", end);
    await act(async () => {
      fireEvent.press(screen.getByLabelText("sleep.logManualSleep"));
    });
    return screen;
  }

  it("replaces the button with the question card and saves nothing until answered", async () => {
    const screen = await logSleep(at(5, 55), at(8, 21));

    await waitFor(() => expect(screen.getByTestId("morning-sleep-confirmation")).toBeTruthy());
    expect(screen.queryByLabelText("sleep.logManualSleep")).toBeNull();
    expect(screen.getByTestId("morning-confirmation-context").props.children).toContain("5:55");
    expect(screen.getByTestId("morning-confirmation-context").props.children).toContain(
      at(5, 55).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
    );
    screen.unmount();
    expect(mockAddSleep).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it.each([
    ["sleep.backToSleep", "night", "confirmed_night_continuation"],
    ["sleep.firstNap", "nap", "confirmed_first_nap"],
  ])("saves the answer %s as a %s sleep", async (label, type, morningClassification) => {
    const screen = await logSleep(at(5, 55), at(8, 21));
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: label }));
    });

    expect(mockAddSleep).toHaveBeenCalledTimes(1);
    expect(mockAddSleep).toHaveBeenCalledWith(
      expect.objectContaining({
        type,
        morningClassification,
        startedAt: at(5, 55),
        endedAt: at(8, 21),
      })
    );
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
  });

  it("saves a morning sleep that ends by day start as night without asking", async () => {
    const screen = await logSleep(at(5), at(6, 30));

    await waitFor(() => expect(mockAddSleep).toHaveBeenCalledTimes(1));
    expect(mockAddSleep).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "night",
        morningClassification: "confirmed_night_continuation",
      })
    );
    expect(screen.queryByTestId("morning-sleep-confirmation")).toBeNull();
  });

  it("leaves sleeps outside the morning window exactly as before", async () => {
    await logSleep(at(2, 30), at(7, 30));

    await waitFor(() => expect(mockAddSleep).toHaveBeenCalledTimes(1));
    const input = mockAddSleep.mock.calls[0][0];
    expect(input.type).toBe("night");
    expect(input).not.toHaveProperty("morningClassification");
    expect(mockLoadSleepRange).not.toHaveBeenCalled();
  });

  it("finds an earlier first nap that is not among the loaded sleeps", async () => {
    jest.setSystemTime(at(12, 0, 30));
    const start = at(5, 40, 2);
    mockGetAllSleeps.mockImplementation(async () => [firstNap(at(4, 0, 2), at(5, 0, 2))]);
    const screen = await logSleep(start, at(8, 0, 2));

    await waitFor(() => expect(mockAddSleep).toHaveBeenCalledTimes(1));
    expect(mockLoadSleepRange).toHaveBeenCalledWith(
      { start: at(3, 57, 2).toISOString(), end: start.toISOString() },
      { failureState: "caller" }
    );
    expect(mockLoadSleepRange.mock.invocationCallOrder[0]).toBeLessThan(
      mockGetAllSleeps.mock.invocationCallOrder[0]
    );
    expect(mockGetAllSleeps).toHaveBeenCalledWith("baby-1");
    expect(mockAddSleep).toHaveBeenCalledWith(
      expect.objectContaining({ type: "nap", morningClassification: "confirmed_first_nap" })
    );
    expect(screen.queryByTestId("morning-sleep-confirmation")).toBeNull();
  });

  it("asks when the earlier-first-nap lookup fails, and still saves a nap when one is on the phone", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    mockLoadSleepRange.mockRejectedValue(new Error("offline"));
    const asked = await logSleep(at(5), at(6, 30));

    await waitFor(() => expect(asked.getByTestId("morning-sleep-confirmation")).toBeTruthy());
    expect(mockAddSleep).not.toHaveBeenCalled();
    asked.unmount();

    mockGetAllSleeps.mockImplementation(async () => [firstNap(at(4), at(4, 30))]);
    const saved = await logSleep(at(5), at(6, 30));

    await waitFor(() => expect(mockAddSleep).toHaveBeenCalledTimes(1));
    expect(mockAddSleep).toHaveBeenCalledWith(
      expect.objectContaining({ type: "nap", morningClassification: "confirmed_first_nap" })
    );
    expect(saved.queryByTestId("morning-sleep-confirmation")).toBeNull();
  });

  it("hides the card when a time changes and evaluates again on the next tap", async () => {
    const screen = await logSleep(at(5, 55), at(8, 21));
    await screen.findByTestId("morning-sleep-confirmation");

    choose(screen, "endTime", at(6, 50));
    expect(screen.queryByTestId("morning-sleep-confirmation")).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByLabelText("sleep.logManualSleep"));
    });

    await waitFor(() => expect(mockAddSleep).toHaveBeenCalledTimes(1));
    expect(mockAddSleep).toHaveBeenCalledWith(
      expect.objectContaining({ type: "night", endedAt: at(6, 50) })
    );
  });

  it("shows no card when the overlap warning is cancelled, and asks after continuing", async () => {
    mockSleeps = [
      { ...firstNap(at(6), at(6, 30)), id: "overlap", morningClassification: "automatic" },
    ];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = await logSleep(at(5, 55), at(8, 21));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    await act(async () => {
      alertSpy.mock.calls[0][2]?.[0]?.onPress?.();
    });
    expect(screen.queryByTestId("morning-sleep-confirmation")).toBeNull();
    expect(mockAddSleep).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByLabelText("sleep.logManualSleep"));
    });
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("morning-sleep-confirmation")).toBeNull();
    await act(async () => {
      alertSpy.mock.calls[1][2]?.[1]?.onPress?.();
    });
    expect(await screen.findByTestId("morning-sleep-confirmation")).toBeTruthy();
    expect(mockAddSleep).not.toHaveBeenCalled();
  });

  it("disables both answers while the save is in flight", async () => {
    let finishSave: (value: unknown) => void = () => {};
    mockAddSleep.mockReturnValue(new Promise((resolve) => { finishSave = resolve; }));
    const screen = await logSleep(at(5, 55), at(8, 21));
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: "sleep.firstNap" }));
    });

    expect(screen.getByRole("button", { name: "sleep.firstNap" }).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "sleep.backToSleep" }).props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByRole("button", { name: "sleep.backToSleep" }));
    await act(async () => {
      finishSave({});
    });
    expect(mockAddSleep).toHaveBeenCalledTimes(1);
  });

  it("asks during onboarding and continues onboarding after the answer", async () => {
    mockParams = { onboardingActivity: "first" };
    const screen = await logSleep(at(5, 55), at(8, 21));
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: "sleep.backToSleep" }));
    });

    expect(mockAddSleep).toHaveBeenCalledWith(
      expect.objectContaining({ type: "night", morningClassification: "confirmed_night_continuation" })
    );
    expect(mockMarkActivitySaved).toHaveBeenCalledWith("sleep");
    expect(mockReplace).toHaveBeenCalledWith("/onboarding/owner/saved");
  });
});
