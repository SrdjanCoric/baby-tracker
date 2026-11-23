import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { StoredTummyTimeEntry } from "@/services/tummyTime-storage";
import EditTummyTimeScreen from "./tummyTime";

const mockUpdateTummyTime = jest.fn();
const mockDeleteTummyTime = jest.fn();
const mockReplace = jest.fn();
let mockTummyTimes: StoredTummyTimeEntry[] = [];

jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => (
      <View testID="datetime-picker" {...props} />
    ),
  };
});

jest.mock("@/contexts/tummyTime-context", () => ({
  useTummyTime: () => ({
    tummyTimes: mockTummyTimes,
    updateTummyTime: mockUpdateTummyTime,
    deleteTummyTime: mockDeleteTummyTime,
  }),
}));

jest.mock("@/contexts", () => ({
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("expo-router", () => ({
  useRouter: () => ({
    canGoBack: () => false,
    back: jest.fn(),
    replace: mockReplace,
  }),
  useLocalSearchParams: () => ({ id: "tummy-1" }),
}));

jest.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));

describe("EditTummyTimeScreen start and duration editing", () => {
  const now = new Date("2026-08-07T12:00:00.000Z");

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockTummyTimes = [
      {
        id: "tummy-1",
        babyId: "baby-1",
        startedAt: "2026-08-07T09:00:00.000Z",
        endedAt: "2026-08-07T10:30:00.000Z",
        durationSeconds: 600,
        notes: "legacy paused tummy time",
        createdAt: "2026-08-07T09:00:00.000Z",
        updatedAt: "2026-08-07T10:30:00.000Z",
      },
    ];
    mockUpdateTummyTime.mockResolvedValue(mockTummyTimes[0]);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function renderInitialized(expectedMinutes = "10") {
    const screen = render(<EditTummyTimeScreen />);
    await waitFor(() =>
      expect(screen.getByLabelText("tummyTime.duration").props.value).toBe(
        expectedMinutes
      )
    );
    return screen;
  }

  function saveState(screen: ReturnType<typeof render>) {
    return screen.getByRole("button", { name: "common.save" }).props
      .accessibilityState;
  }

  function openStartPicker(screen: ReturnType<typeof render>) {
    fireEvent.press(
      screen.getByRole("button", {
        name: "tummyTime.startTime feeding.selectTime",
      })
    );
    return screen.getByTestId("datetime-picker");
  }

  it("shows Start and an editable Duration with no End picker or derived duration box", async () => {
    const screen = await renderInitialized();

    expect(screen.getByTestId("duration-minutes-input").props.value).toBe("10");
    expect(screen.queryByTestId("duration-minutes-value")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "tummyTime.endTime feeding.selectDate",
      })
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "tummyTime.endTime feeding.selectTime",
      })
    ).toBeNull();
    expect(screen.queryByText("1h 30m")).toBeNull();
    expect(screen.queryByText("10m")).toBeNull();
  });

  it("prefills the stored start and bounds Start by the duration", async () => {
    const screen = await renderInitialized();

    fireEvent.press(
      screen.getByRole("button", {
        name: "tummyTime.startTime feeding.selectDate",
      })
    );
    expect(screen.getByTestId("datetime-picker").props).toEqual(
      expect.objectContaining({
        value: new Date("2026-08-07T09:00:00.000Z"),
        maximumDate: new Date("2026-08-07T11:50:00.000Z"),
      })
    );
  });

  it("prefills the active duration when the entry stores none", async () => {
    mockTummyTimes = [
      { ...mockTummyTimes[0], durationSeconds: undefined, pausedSeconds: 300 },
    ];

    await renderInitialized("85");
  });

  it("shows no paused text for a paused tummy time", async () => {
    mockTummyTimes = [
      {
        ...mockTummyTimes[0],
        startedAt: "2026-08-07T10:00:00.000Z",
        endedAt: "2026-08-07T10:12:00.000Z",
        durationSeconds: 600,
        pausedSeconds: 120,
      },
    ];
    const screen = await renderInitialized();

    expect(screen.queryByTestId("paused-line")).toBeNull();
    expect(screen.queryByText("common.timerPaused")).toBeNull();
    expect(screen.queryByText("2m")).toBeNull();
  });

  it("saves an edited Duration with the pause added to End but not to Duration", async () => {
    mockTummyTimes = [
      {
        ...mockTummyTimes[0],
        startedAt: "2026-08-07T10:00:00.000Z",
        endedAt: "2026-08-07T10:12:00.000Z",
        durationSeconds: 600,
        pausedSeconds: 120,
      },
    ];
    const screen = await renderInitialized();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "15");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).toMatchObject({
      startedAt: new Date("2026-08-07T10:00:00.000Z"),
      endedAt: new Date("2026-08-07T10:17:00.000Z"),
      durationSeconds: 900,
    });
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty(
      "pausedSeconds"
    );
  });

  it("includes the pause in the Start bound and follows an edited Duration", async () => {
    mockTummyTimes = [{ ...mockTummyTimes[0], pausedSeconds: 180 }];
    const screen = await renderInitialized();

    expect(openStartPicker(screen).props.maximumDate).toEqual(
      new Date("2026-08-07T11:47:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "30");
    expect(openStartPicker(screen).props.maximumDate).toEqual(
      new Date("2026-08-07T11:27:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "0");
    expect(openStartPicker(screen).props.maximumDate).toEqual(
      new Date("2026-08-07T11:56:00.000Z")
    );
  });

  it("keeps the exact stored seconds and the pause when only Start moves", async () => {
    mockTummyTimes = [
      {
        ...mockTummyTimes[0],
        startedAt: "2026-08-07T10:00:00.000Z",
        endedAt: "2026-08-07T10:12:05.000Z",
        durationSeconds: 605,
        pausedSeconds: 120,
      },
    ];
    const screen = await renderInitialized();

    fireEvent(
      openStartPicker(screen),
      "change",
      {},
      new Date("2026-08-07T09:58:00.000Z")
    );
    expect(screen.getByLabelText("tummyTime.duration").props.value).toBe("10");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).toEqual({
      notes: "legacy paused tummy time",
      startedAt: new Date("2026-08-07T09:58:00.000Z"),
      endedAt: new Date("2026-08-07T10:10:05.000Z"),
      durationSeconds: 605,
    });
  });

  it("preserves a legacy counted-pause duration when Start moves", async () => {
    mockTummyTimes = [
      { ...mockTummyTimes[0], pausedSeconds: 180, durationSeconds: 5400 },
    ];
    const screen = await renderInitialized("90");

    fireEvent(
      openStartPicker(screen),
      "change",
      {},
      new Date("2026-08-07T09:01:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).toMatchObject({
      startedAt: new Date("2026-08-07T09:01:00.000Z"),
      endedAt: new Date("2026-08-07T10:31:00.000Z"),
      durationSeconds: 5400,
    });
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty(
      "pausedSeconds"
    );
  });

  it("leaves stored times and duration untouched on a note-only save", async () => {
    const screen = await renderInitialized();
    fireEvent.changeText(screen.getByTestId("notes-input"), "updated note");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty(
      "startedAt"
    );
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty("endedAt");
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty(
      "durationSeconds"
    );
  });

  it("writes Start, the derived End and the entered Duration after a Duration edit", async () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = await renderInitialized();
    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "60");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).toEqual({
      notes: "legacy paused tummy time",
      startedAt: new Date("2026-08-07T09:00:00.000Z"),
      endedAt: new Date("2026-08-07T10:00:00.000Z"),
      durationSeconds: 3600,
    });
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("cancels a tummy-time edit that overlaps another record", async () => {
    mockTummyTimes = [
      mockTummyTimes[0],
      {
        ...mockTummyTimes[0],
        id: "tummy-2",
        startedAt: "2026-08-07T09:30:00.000Z",
        endedAt: "2026-08-07T11:00:00.000Z",
        durationSeconds: 5400,
      },
    ];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = await renderInitialized();
    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "60");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    await act(async () => alertSpy.mock.calls[0][2]?.[0]?.onPress?.());
    expect(mockUpdateTummyTime).not.toHaveBeenCalled();
  });

  it("continues through a tummy-time edit warning and keeps the other record", async () => {
    const overlap: StoredTummyTimeEntry = {
      ...mockTummyTimes[0],
      id: "tummy-2",
      startedAt: "2026-08-07T09:30:00.000Z",
      endedAt: "2026-08-07T11:00:00.000Z",
      durationSeconds: 5400,
    };
    mockTummyTimes = [mockTummyTimes[0], overlap];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = await renderInitialized();
    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "60");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    await act(async () => alertSpy.mock.calls[0][2]?.[1]?.onPress?.());
    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime).toHaveBeenCalledWith(
      "tummy-1",
      expect.objectContaining({
        startedAt: new Date("2026-08-07T09:00:00.000Z"),
        endedAt: new Date("2026-08-07T10:00:00.000Z"),
        durationSeconds: 3600,
      })
    );
  });

  it("keeps an unfinished row clean and writes no end when only Start changes", async () => {
    mockTummyTimes = [
      {
        ...mockTummyTimes[0],
        startedAt: new Date(now.getTime() - 10 * 60_000).toISOString(),
        endedAt: undefined,
        durationSeconds: undefined,
      },
    ];
    const screen = await renderInitialized();

    const preventRemove = jest.requireMock("expo-router/react-navigation")
      .usePreventRemove as jest.Mock;
    const lastCall =
      preventRemove.mock.calls[preventRemove.mock.calls.length - 1];
    expect(lastCall[0]).toBe(false);

    const picker = openStartPicker(screen);
    expect(picker.props.maximumDate).toEqual(new Date(now.getTime() - 60_000));
    const editedStart = new Date(now.getTime() - 20 * 60_000);
    fireEvent(picker, "change", {}, editedStart);
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).toEqual(
      expect.objectContaining({ startedAt: editedStart })
    );
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty("endedAt");
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty(
      "durationSeconds"
    );
  });

  it("lets a Start-only edit save on an unfinished row shorter than a minute", async () => {
    mockTummyTimes = [
      {
        ...mockTummyTimes[0],
        startedAt: new Date(now.getTime() - 30_000).toISOString(),
        endedAt: undefined,
        durationSeconds: undefined,
      },
    ];
    const screen = await renderInitialized("0");

    const editedStart = new Date(now.getTime() - 5 * 60_000);
    fireEvent(openStartPicker(screen), "change", {}, editedStart);

    expect(screen.queryByText("validation.durationMinimum1m")).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).toEqual(
      expect.objectContaining({ startedAt: editedStart })
    );
    expect(mockUpdateTummyTime.mock.calls[0][1]).not.toHaveProperty("endedAt");
  });

  it("writes an end for an unfinished row once Duration is edited", async () => {
    const startedAt = new Date(now.getTime() - 10 * 60_000);
    mockTummyTimes = [
      {
        ...mockTummyTimes[0],
        startedAt: startedAt.toISOString(),
        endedAt: undefined,
        durationSeconds: undefined,
      },
    ];
    const screen = await renderInitialized();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "5");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateTummyTime).toHaveBeenCalledTimes(1));
    expect(mockUpdateTummyTime.mock.calls[0][1]).toMatchObject({
      startedAt,
      endedAt: new Date(startedAt.getTime() + 5 * 60_000),
      durationSeconds: 300,
    });
  });

  it("allows exactly two hours and disables Save with an error above it", async () => {
    const screen = await renderInitialized();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "120");
    expect(saveState(screen)).toEqual({ disabled: false });
    expect(screen.queryByText("validation.durationTooLong2h")).toBeNull();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "121");
    expect(saveState(screen)).toEqual({ disabled: true });
    expect(screen.getByText("validation.durationTooLong2h")).toBeTruthy();
  });

  it("disables Save with an error below one minute or when Duration is empty", async () => {
    const screen = await renderInitialized();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "0");
    expect(saveState(screen)).toEqual({ disabled: true });
    expect(screen.getByText("validation.durationMinimum1m")).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "");
    expect(saveState(screen)).toEqual({ disabled: true });
    expect(screen.getByText("validation.durationRequired")).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "1");
    expect(saveState(screen)).toEqual({ disabled: false });
    expect(screen.queryByText("validation.durationMinimum1m")).toBeNull();
  });

  it("disables Save when the entered Duration would end in the future", async () => {
    mockTummyTimes = [
      {
        ...mockTummyTimes[0],
        startedAt: "2026-08-07T11:00:00.000Z",
        endedAt: "2026-08-07T11:10:00.000Z",
        durationSeconds: 600,
      },
    ];
    const screen = await renderInitialized();

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "60");
    expect(saveState(screen)).toEqual({ disabled: false });

    fireEvent.changeText(screen.getByLabelText("tummyTime.duration"), "61");
    expect(saveState(screen)).toEqual({ disabled: true });
    expect(screen.getByText("validation.endTimeNotInFuture")).toBeTruthy();
  });
});
