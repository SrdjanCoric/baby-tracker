import React from "react";
import { Alert, Platform } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { StoredFeedingEntry } from "@/services/feeding-storage";
import EditFeedingScreen from "./feeding";

const mockUpdateFeeding = jest.fn();
const mockDeleteFeeding = jest.fn();
const mockReplace = jest.fn();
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

jest.mock("@/contexts/feeding-context", () => ({
  useFeeding: () => ({
    feedings: mockFeedings,
    updateFeeding: mockUpdateFeeding,
    deleteFeeding: mockDeleteFeeding,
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
  useLocalSearchParams: () => ({ id: "feeding-1" }),
}));

jest.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));

type Screen = ReturnType<typeof render>;

// Separate sides show Duration as read-only text; both sides at once make it the typed field.
function shownDuration(screen: Screen): string | undefined {
  const input = screen.queryByLabelText("feeding.duration");
  if (input) return input.props.value;
  const label: string = screen.getByTestId("duration-minutes-value").props.accessibilityLabel;
  return label.match(/^feeding\.duration: (\d+) common\.min$/)?.[1];
}

function bothAtOnceSwitch(screen: Screen) {
  return screen.getByTestId("both-sides-at-once-switch");
}

describe("EditFeedingScreen clock-time editing", () => {
  const now = new Date("2026-08-07T12:00:00.000Z");
  const originalPlatformOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockFeedings = [
      {
        id: "feeding-1",
        babyId: "baby-1",
        type: "breast",
        side: "left",
        startedAt: "2026-08-07T08:00:00.000Z",
        endedAt: "2026-08-07T10:00:00.000Z",
        durationSeconds: 1800,
        notes: "legacy paused feeding",
        createdAt: "2026-08-07T08:00:00.000Z",
        updatedAt: "2026-08-07T10:00:00.000Z",
      },
    ];
    mockUpdateFeeding.mockResolvedValue(mockFeedings[0]);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    Object.defineProperty(Platform, "OS", {
      value: originalPlatformOS,
      configurable: true,
    });
  });

  async function renderInitialized(durationMinutes = "30") {
    const screen = render(<EditFeedingScreen />);
    await waitFor(() => expect(shownDuration(screen)).toBe(durationMinutes));
    return screen;
  }

  function chooseTime(
    screen: Screen,
    label: string,
    value: Date
  ) {
    fireEvent.press(screen.getByRole("button", { name: label }));
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, value);
  }

  it("bounds Start so the derived End, pause included, stays in the past", async () => {
    mockFeedings = [{ ...mockFeedings[0], pausedSeconds: 180 }];
    const screen = await renderInitialized();
    fireEvent.press(screen.getByRole("button", { name: "feeding.startTime feeding.selectDate" }));
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date(now.getTime() - (1800 + 180) * 1000)
    );
  });

  it("keeps stored pauses excluded after a start-time edit", async () => {
    mockFeedings = [{ ...mockFeedings[0], pausedSeconds: 180 }];
    const screen = await renderInitialized();
    chooseTime(
      screen,
      "feeding.startTime feeding.selectTime",
      new Date("2026-08-07T08:01:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toMatchObject({
      durationSeconds: 1800,
      endedAt: new Date("2026-08-07T08:34:00.000Z"),
    });
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty(
      "pausedSeconds",
    );
  });

  it("preserves a legacy counted-pause duration when editing", async () => {
    mockFeedings = [{ ...mockFeedings[0], pausedSeconds: 180, durationSeconds: 7200 }];
    const screen = await renderInitialized("120");
    expect(screen.queryByText(/Paused/)).toBeNull();
    chooseTime(
      screen,
      "feeding.startTime feeding.selectTime",
      new Date("2026-08-07T08:01:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toMatchObject({
      durationSeconds: 7200,
      endedAt: new Date("2026-08-07T10:01:00.000Z"),
    });
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty(
      "pausedSeconds",
    );
  });

  it("prefills Start and Duration from the stored feed and offers no End picker", async () => {
    const screen = await renderInitialized();

    fireEvent.press(
      screen.getByRole("button", {
        name: "feeding.startTime feeding.selectDate",
      })
    );
    expect(screen.getByTestId("datetime-picker").props.value).toEqual(
      new Date("2026-08-07T08:00:00.000Z")
    );
    expect(
      screen.queryByRole("button", { name: "feeding.endTime feeding.selectDate" })
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "feeding.endTime feeding.selectTime" })
    ).toBeNull();
  });

  it("shows a counted-pause feed with its full duration and no annotation", async () => {
    mockFeedings = [
      {
        ...mockFeedings[0],
        durationSeconds: 7200,
        notes: undefined,
      },
    ];

    const screen = await renderInitialized("120");

    expect(screen.queryByText(/elapsed|not counted|Paused/i)).toBeNull();
  });

  it("opens a recent feed without an endedAt without becoming dirty", async () => {
    mockFeedings = [
      {
        ...mockFeedings[0],
        startedAt: new Date(now.getTime() - 30 * 1000).toISOString(),
        endedAt: undefined,
        durationSeconds: 0,
      },
    ];
    await renderInitialized("0");

    const preventRemove = jest.requireMock("expo-router/react-navigation")
      .usePreventRemove as jest.Mock;
    const lastPreventRemoveCall =
      preventRemove.mock.calls[preventRemove.mock.calls.length - 1];
    expect(lastPreventRemoveCall[0]).toBe(false);
  });

  it("leaves stored times and duration untouched on a note-only save or when the minutes move to the other side", async () => {
    const noteScreen = await renderInitialized();
    fireEvent.changeText(
      noteScreen.getByPlaceholderText("feeding.notesPlaceholder"),
      "updated note"
    );
    fireEvent.press(noteScreen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("startedAt");
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("endedAt");
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("durationSeconds");
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("leftDurationSeconds");
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("rightDurationSeconds");

    mockUpdateFeeding.mockClear();
    const sideScreen = await renderInitialized();
    // The same 30 minutes on Right instead of Left keeps the total, so no time changes.
    fireEvent.changeText(sideScreen.getByLabelText("feeding.left"), "");
    fireEvent.changeText(sideScreen.getByLabelText("feeding.right"), "30");
    expect(shownDuration(sideScreen)).toBe("30");
    fireEvent.press(sideScreen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toMatchObject({
      side: "right",
      leftDurationSeconds: 0,
      rightDurationSeconds: 1800,
    });
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("startedAt");
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("endedAt");
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("durationSeconds");
  });

  it.each([
    ["without side minutes", undefined],
    ["with stored Right minutes", 1800],
  ])(
    "lowers Duration with Right on a right-side feed %s",
    async (_description, rightDurationSeconds) => {
      mockFeedings = [{ ...mockFeedings[0], side: "right", rightDurationSeconds }];
      const screen = await renderInitialized();
      expect(screen.getByLabelText("feeding.left").props.value).toBe("");
      expect(screen.getByLabelText("feeding.right").props.value).toBe("30");

      fireEvent.changeText(screen.getByLabelText("feeding.right"), "20");
      expect(shownDuration(screen)).toBe("20");
      fireEvent.press(screen.getByRole("button", { name: "common.save" }));

      await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
      expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          side: "right",
          durationSeconds: 1200,
          leftDurationSeconds: 0,
          rightDurationSeconds: 1200,
          endedAt: new Date("2026-08-07T08:20:00.000Z"),
        })
      );
    }
  );

  it.each([
    [
      "shorter than one minute",
      "2026-08-07T11:59:20.000Z",
      "2026-08-07T12:00:00.000Z",
      40,
    ],
    [
      "longer than two hours",
      "2026-08-07T08:50:00.000Z",
      "2026-08-07T12:00:00.000Z",
      11_400,
    ],
  ])(
    "allows a note-only save when the stored breast interval is %s",
    async (_description, startedAt, endedAt, durationSeconds) => {
      mockFeedings = [
        {
          ...mockFeedings[0],
          startedAt,
          endedAt,
          durationSeconds,
        },
      ];
      const screen = render(<EditFeedingScreen />);
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "common.save" })).toBeTruthy()
      );

      fireEvent.changeText(
        screen.getByPlaceholderText("feeding.notesPlaceholder"),
        "updated note"
      );
      const save = screen.getByRole("button", { name: "common.save" });
      expect(save.props.accessibilityState).toEqual(
        expect.objectContaining({ disabled: false })
      );
      fireEvent.press(save);

      await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
      expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("startedAt");
      expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("endedAt");
      expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty(
        "durationSeconds"
      );
    }
  );

  it("writes Start, Duration and the derived End after a side edit changes Duration", async () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = await renderInitialized();
    fireEvent.changeText(screen.getByLabelText("feeding.left"), "90");
    expect(shownDuration(screen)).toBe("90");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        startedAt: new Date("2026-08-07T08:00:00.000Z"),
        endedAt: new Date("2026-08-07T09:30:00.000Z"),
        durationSeconds: 5400,
        side: "left",
        leftDurationSeconds: 5400,
        rightDurationSeconds: 0,
      })
    );
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("cancels a feeding edit that overlaps another record", async () => {
    mockFeedings = [
      mockFeedings[0],
      {
        ...mockFeedings[0],
        id: "feeding-2",
        startedAt: "2026-08-07T08:15:00.000Z",
        endedAt: "2026-08-07T08:45:00.000Z",
        durationSeconds: 1800,
      },
    ];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = await renderInitialized();
    chooseTime(
      screen,
      "feeding.startTime feeding.selectTime",
      new Date("2026-08-07T08:30:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    await act(async () => alertSpy.mock.calls[0][2]?.[0]?.onPress?.());
    expect(mockUpdateFeeding).not.toHaveBeenCalled();
  });

  it("continues through a feeding edit warning and keeps the other record", async () => {
    const overlap: StoredFeedingEntry = {
      ...mockFeedings[0],
      id: "feeding-2",
      startedAt: "2026-08-07T08:15:00.000Z",
      endedAt: "2026-08-07T08:45:00.000Z",
      durationSeconds: 1800,
    };
    mockFeedings = [mockFeedings[0], overlap];
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = await renderInitialized();
    chooseTime(
      screen,
      "feeding.startTime feeding.selectTime",
      new Date("2026-08-07T08:30:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    await act(async () => alertSpy.mock.calls[0][2]?.[1]?.onPress?.());
    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding).toHaveBeenCalledWith(
      "feeding-1",
      expect.objectContaining({
        startedAt: new Date("2026-08-07T08:30:00.000Z"),
        endedAt: new Date("2026-08-07T09:00:00.000Z"),
        durationSeconds: 1800,
      })
    );
  });

  it("does not synthesize an endpoint when only Start changes on an unfinished breast feed", async () => {
    mockFeedings = [
      {
        ...mockFeedings[0],
        startedAt: "2026-08-07T11:00:00.000Z",
        endedAt: undefined,
        durationSeconds: undefined,
      },
    ];
    const screen = await renderInitialized("60");
    const editedStart = new Date("2026-08-07T11:15:00.000Z");

    chooseTime(screen, "feeding.startTime feeding.selectTime", editedStart);
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1].startedAt).toEqual(editedStart);
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("endedAt");
    expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty(
      "durationSeconds"
    );
  });

  it("refreshes the Start ceiling and enforces the one-minute and two-hour Duration limits", async () => {
    const screen = await renderInitialized();
    jest.setSystemTime(new Date("2026-08-07T12:05:00.000Z"));
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectTime" })
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-07T11:35:00.000Z")
    );
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));

    const save = () => screen.getByRole("button", { name: "common.save" });
    // With Right blank, Left alone sets Duration; a blank side counts as zero.
    for (const [minutes, message] of [
      ["121", "validation.durationTooLong2h"],
      ["0", "validation.durationMinimum1m"],
      ["", "validation.durationMinimum1m"],
    ]) {
      fireEvent.changeText(screen.getByLabelText("feeding.left"), minutes);
      expect(save().props.accessibilityState).toEqual({ disabled: true });
      expect(screen.getByText(message)).toBeTruthy();
    }
    fireEvent.changeText(screen.getByLabelText("feeding.left"), "120");
    expect(save().props.accessibilityState).toEqual({ disabled: false });
    expect(screen.queryByText(/^validation\./)).toBeNull();
  });

  it.each(["bottle", "solid"] as const)("checks for a duplicate %s only after moving the start", async type => {
    const original = { ...mockFeedings[0], type, endedAt: undefined, durationSeconds: undefined };
    mockFeedings = [original, { ...original, id: "neighbor", startedAt: "2026-08-07T09:00:00Z" }];
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const ui = render(<EditFeedingScreen />);
    chooseTime(ui, "feeding.selectTime", new Date("2026-08-07T09:01:00Z"));
    fireEvent.press(ui.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(mockUpdateFeeding).not.toHaveBeenCalled();
  });

  it("saves a notes-only edit of a bottle feed whose stored start is in the future", async () => {
    mockFeedings = [
      {
        ...mockFeedings[0],
        type: "bottle",
        side: undefined,
        endedAt: undefined,
        durationSeconds: undefined,
        amountMl: 120,
        contentType: "formula",
        startedAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      },
    ];
    const screen = render(<EditFeedingScreen />);
    fireEvent.changeText(await screen.findByPlaceholderText("feeding.notesPlaceholder"), "changed");
    fireEvent.press(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalled());
    expect(screen.queryByText("validation.startTimeNotInFuture")).toBeNull();
  });

  it.each(["bottle", "solid"] as const)(
    "edits the %s start up to now without adding a duration",
    async (type) => {
      mockFeedings = [
        {
          ...mockFeedings[0],
          type,
          side: undefined,
          endedAt: undefined,
          durationSeconds: undefined,
          amountMl: type === "bottle" ? 120 : undefined,
          contentType: type === "bottle" ? "formula" : undefined,
          foodType: type === "solid" ? "banana" : undefined,
        },
      ];
      const screen = render(<EditFeedingScreen />);
      await waitFor(() => expect(screen.getByRole("button", { name: "common.save" })).toBeTruthy());

      chooseTime(screen, "feeding.selectTime", new Date(now.getTime() + 1));
      fireEvent.press(screen.getByRole("button", { name: "common.save" }));
      expect(screen.getByText("validation.startTimeNotInFuture")).toBeTruthy();
      expect(mockUpdateFeeding).not.toHaveBeenCalled();
      chooseTime(screen, "feeding.selectDate", now);
      expect(screen.queryByText("feeding.endTime")).toBeNull();
      expect(screen.queryByLabelText("feeding.duration")).toBeNull();
      expect(screen.queryByTestId("duration-minutes-value")).toBeNull();
      expect(screen.queryByText("Minutes per side")).toBeNull();
      expect(screen.queryByTestId("both-sides-at-once-switch")).toBeNull();
      fireEvent.changeText(
        screen.getByDisplayValue(type === "bottle" ? "120" : "banana"),
        type === "bottle" ? "150" : "avocado"
      );
      fireEvent.press(screen.getByRole("button", { name: "common.save" }));

      await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
      expect(mockUpdateFeeding.mock.calls[0][1]).toHaveProperty("startedAt", now);
      expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty("endedAt");
      expect(mockUpdateFeeding.mock.calls[0][1]).not.toHaveProperty(
        "durationSeconds"
      );
    }
  );

  it("keeps an open Android picker stable across unrelated rerenders", async () => {
    Object.defineProperty(Platform, "OS", {
      value: "android",
      configurable: true,
    });
    const screen = await renderInitialized();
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

describe("EditFeedingScreen breast duration and minutes per side", () => {
  const now = new Date("2026-08-07T12:00:00.000Z");
  // Left then Right, one after the other: stored as "both", but not both at once.
  const storyFeed: StoredFeedingEntry = {
    id: "feeding-1",
    babyId: "baby-1",
    type: "breast",
    side: "both",
    lastFinishedSide: "left",
    startedAt: "2026-08-07T11:00:00.000Z",
    endedAt: "2026-08-07T11:09:00.000Z",
    durationSeconds: 360,
    pausedSeconds: 180,
    leftDurationSeconds: 300,
    rightDurationSeconds: 60,
    createdAt: "2026-08-07T11:00:00.000Z",
    updatedAt: "2026-08-07T11:09:00.000Z",
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockFeedings = [storyFeed];
    mockUpdateFeeding.mockResolvedValue(storyFeed);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function renderStory(durationMinutes = "6") {
    const screen = render(<EditFeedingScreen />);
    await waitFor(() => expect(shownDuration(screen)).toBe(durationMinutes));
    return screen;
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

  function save(screen: Screen) {
    return screen.getByRole("button", { name: "common.save" });
  }

  function flipBothAtOnce(screen: Screen) {
    fireEvent(bothAtOnceSwitch(screen), "valueChange", !bothAtOnceSwitch(screen).props.value);
  }

  function moveStart(screen: Screen, iso: string) {
    fireEvent.press(
      screen.getByRole("button", { name: "feeding.startTime feeding.selectTime" })
    );
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, new Date(iso));
  }

  it("shows Start, a read-only Duration, minutes per side, the both-at-once switch and Notes in order", async () => {
    const screen = await renderStory();

    expect(screen.getByLabelText("feeding.left").props.value).toBe("5");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("1");
    expect(screen.queryByLabelText("feeding.duration")).toBeNull();
    expect(screen.getByTestId("duration-minutes-value").props.accessibilityLabel).toBe(
      "feeding.duration: 6 common.min"
    );
    expect(
      screen.queryByRole("button", { name: "feeding.endTime feeding.selectTime" })
    ).toBeNull();
    expect(screen.queryByText("feeding.endTime")).toBeNull();
    expect(screen.queryByText("feeding.side")).toBeNull();

    const texts = renderedTexts(screen);
    const order = [
      "feeding.startTime",
      "feeding.duration",
      "common.min",
      "Minutes per side",
      "feeding.left",
      "feeding.right",
      "feeding.bothSidesAtOnce",
      "common.notes",
    ].map((text) => texts.indexOf(text));
    expect(order).not.toContain(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("shows no paused or ends text for a paused feed", async () => {
    const screen = await renderStory();

    expect(screen.queryByText(/Paused|ends/)).toBeNull();
    expect(renderedTexts(screen).filter((text) => /Paused|ends/.test(text))).toEqual([]);
  });

  it("opens a sequential both-sides feed with the switch off and its sides filled in", async () => {
    mockFeedings = [
      {
        ...storyFeed,
        lastFinishedSide: "right",
        endedAt: "2026-08-07T11:18:00.000Z",
        durationSeconds: 900,
        leftDurationSeconds: 600,
        rightDurationSeconds: 300,
      },
    ];
    const screen = await renderStory("15");

    expect(bothAtOnceSwitch(screen).props.value).toBe(false);
    expect(screen.getByLabelText("feeding.left").props.value).toBe("10");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("5");
    expect(screen.queryByLabelText("feeding.duration")).toBeNull();
  });

  it("keeps the total when the switch flips either way", async () => {
    mockFeedings = [
      {
        ...storyFeed,
        endedAt: "2026-08-07T11:18:00.000Z",
        durationSeconds: 900,
        leftDurationSeconds: 600,
        rightDurationSeconds: 300,
      },
    ];
    const screen = await renderStory("15");

    flipBothAtOnce(screen);
    expect(bothAtOnceSwitch(screen).props.value).toBe(true);
    expect(screen.getByLabelText("feeding.duration").props.value).toBe("15");
    expect(screen.queryByLabelText("feeding.left")).toBeNull();
    expect(screen.queryByText("Minutes per side")).toBeNull();

    flipBothAtOnce(screen);
    expect(bothAtOnceSwitch(screen).props.value).toBe(false);
    expect(screen.getByLabelText("feeding.left").props.value).toBe("15");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("");
    expect(shownDuration(screen)).toBe("15");

    flipBothAtOnce(screen);
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    const input = mockUpdateFeeding.mock.calls[0][1];
    expect(input).toEqual(
      expect.objectContaining({
        side: "both",
        leftDurationSeconds: 900,
        rightDurationSeconds: 900,
      })
    );
    // The total did not change, so neither do the times.
    expect(input).not.toHaveProperty("startedAt");
    expect(input).not.toHaveProperty("endedAt");
    expect(input).not.toHaveProperty("durationSeconds");
  });

  it.each([
    ["without side minutes", undefined, 0],
    ["whose sides each ran the whole feed", 1230, 1200],
  ])(
    "opens a both-at-once feed %s with the switch on and saves an edited Duration on both sides",
    async (_description, leftDurationSeconds, rightDurationSeconds) => {
      mockFeedings = [
        {
          ...storyFeed,
          endedAt: "2026-08-07T11:23:00.000Z",
          durationSeconds: 1200,
          leftDurationSeconds,
          rightDurationSeconds,
        },
      ];
      const screen = await renderStory("20");

      expect(bothAtOnceSwitch(screen).props.value).toBe(true);
      expect(screen.queryByLabelText("feeding.left")).toBeNull();
      expect(screen.queryByLabelText("feeding.right")).toBeNull();
      expect(screen.queryByText("Minutes per side")).toBeNull();
      expect(screen.queryByTestId("duration-minutes-value")).toBeNull();

      fireEvent.changeText(screen.getByLabelText("feeding.duration"), "25");
      fireEvent.press(save(screen));

      await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
      expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          side: "both",
          durationSeconds: 1500,
          leftDurationSeconds: 1500,
          rightDurationSeconds: 1500,
          endedAt: new Date("2026-08-07T11:28:00.000Z"),
        })
      );
    }
  );

  it("requires a Duration when both sides run at once", async () => {
    mockFeedings = [
      { ...storyFeed, leftDurationSeconds: undefined, rightDurationSeconds: undefined },
    ];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.duration"), "");
    expect(screen.getByText("validation.durationRequired")).toBeTruthy();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });
  });

  it("saves the corrected story: Left 2 makes Duration 3, End from Start plus Duration plus Paused", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "2");
    expect(shownDuration(screen)).toBe("3");
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    const input = mockUpdateFeeding.mock.calls[0][1];
    expect(input).toEqual(
      expect.objectContaining({
        startedAt: new Date("2026-08-07T11:00:00.000Z"),
        endedAt: new Date("2026-08-07T11:06:00.000Z"),
        durationSeconds: 180,
        leftDurationSeconds: 120,
        rightDurationSeconds: 60,
        // Both sides were used, so the side is the one finished last.
        side: "left",
      })
    );
    expect(input).not.toHaveProperty("pausedSeconds");
  });

  it("keeps an untouched side's exact stored seconds when the other side changes", async () => {
    mockFeedings = [{ ...storyFeed, durationSeconds: 390, leftDurationSeconds: 330 }];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.right"), "2");
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        durationSeconds: 450,
        leftDurationSeconds: 330,
        rightDurationSeconds: 120,
      })
    );
  });

  it("shows the stored Duration until a side is edited, then Left plus Right", async () => {
    mockFeedings = [{ ...storyFeed, durationSeconds: 300, leftDurationSeconds: 330 }];
    const screen = await renderStory("5");

    expect(save(screen).props.accessibilityState).toEqual({ disabled: false });

    fireEvent.changeText(screen.getByLabelText("feeding.right"), "2");
    expect(shownDuration(screen)).toBe("7");
  });

  it("treats a re-typed value with a leading zero as unchanged", async () => {
    mockFeedings = [{ ...storyFeed, durationSeconds: 390, leftDurationSeconds: 330 }];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "05");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "01");
    fireEvent.changeText(
      screen.getByPlaceholderText("feeding.notesPlaceholder"),
      "changed"
    );
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    const input = mockUpdateFeeding.mock.calls[0][1];
    expect(input).not.toHaveProperty("durationSeconds");
    expect(input).not.toHaveProperty("endedAt");
    expect(input).not.toHaveProperty("leftDurationSeconds");
    expect(input).not.toHaveProperty("rightDurationSeconds");
  });

  it("limits Duration and side fields to three digits", async () => {
    const screen = await renderStory();

    for (const label of ["feeding.left", "feeding.right"]) {
      expect(screen.getByLabelText(label).props.maxLength).toBe(3);
    }
    flipBothAtOnce(screen);
    expect(screen.getByLabelText("feeding.duration").props.maxLength).toBe(3);
  });

  it("saves a blank side as zero minutes and blocks Save when both sides are blank", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "");
    expect(screen.getByText("validation.durationMinimum1m")).toBeTruthy();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "5");
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        side: "left",
        durationSeconds: 300,
        leftDurationSeconds: 300,
        rightDurationSeconds: 0,
        endedAt: new Date("2026-08-07T11:08:00.000Z"),
      })
    );
  });

  it("slides the whole feed when Start moves, keeping Duration, sides and the pause", async () => {
    const screen = await renderStory();

    moveStart(screen, "2026-08-07T10:30:00.000Z");
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));

    expect(shownDuration(screen)).toBe("6");
    expect(screen.getByLabelText("feeding.left").props.value).toBe("5");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("1");
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    const input = mockUpdateFeeding.mock.calls[0][1];
    expect(input).toEqual(
      expect.objectContaining({
        startedAt: new Date("2026-08-07T10:30:00.000Z"),
        endedAt: new Date("2026-08-07T10:39:00.000Z"),
        durationSeconds: 360,
      })
    );
    expect(input).not.toHaveProperty("leftDurationSeconds");
    expect(input).not.toHaveProperty("rightDurationSeconds");
  });

  it("lets Duration win over a stored End that disagrees with it", async () => {
    mockFeedings = [{ ...storyFeed, endedAt: "2026-08-07T11:20:00.000Z" }];
    const screen = await renderStory();

    moveStart(screen, "2026-08-07T10:30:00.000Z");
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        durationSeconds: 360,
        endedAt: new Date("2026-08-07T10:39:00.000Z"),
      })
    );
  });

  it("writes a running feed's End only once a side changes its Duration, pause included", async () => {
    mockFeedings = [
      {
        ...storyFeed,
        startedAt: "2026-08-07T11:51:00.000Z",
        endedAt: undefined,
        durationSeconds: 360,
      },
    ];
    const screen = await renderStory();
    expect(screen.queryByText(/Paused|ends/)).toBeNull();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "4");
    expect(shownDuration(screen)).toBe("5");
    expect(screen.queryByText(/Paused|ends/)).toBeNull();
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        durationSeconds: 300,
        endedAt: new Date("2026-08-07T11:59:00.000Z"),
      })
    );
  });

  it("keeps an untouched Duration's exact seconds when Start moves", async () => {
    mockFeedings = [{ ...storyFeed, durationSeconds: 390 }];
    const screen = await renderStory();

    moveStart(screen, "2026-08-07T10:30:00.000Z");
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    expect(mockUpdateFeeding.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        durationSeconds: 390,
        endedAt: new Date("2026-08-07T10:39:30.000Z"),
      })
    );
  });

  it("never touches the sides on a note-only save", async () => {
    const screen = await renderStory();

    fireEvent.changeText(
      screen.getByPlaceholderText("feeding.notesPlaceholder"),
      "changed"
    );
    fireEvent.press(save(screen));

    await waitFor(() => expect(mockUpdateFeeding).toHaveBeenCalledTimes(1));
    const input = mockUpdateFeeding.mock.calls[0][1];
    expect(input).toEqual(expect.objectContaining({ side: "both", notes: "changed" }));
    expect(input).not.toHaveProperty("leftDurationSeconds");
    expect(input).not.toHaveProperty("rightDurationSeconds");
    expect(input).not.toHaveProperty("lastFinishedSide");
  });

  it.each([
    ["left", "6", ""],
    ["right", "", "6"],
  ] as const)(
    "prefills %s with Duration for a one-side feed without side minutes",
    async (side, left, right) => {
      mockFeedings = [
        {
          ...storyFeed,
          side,
          leftDurationSeconds: undefined,
          rightDurationSeconds: 0,
        },
      ];
      const screen = await renderStory();

      expect(bothAtOnceSwitch(screen).props.value).toBe(false);
      expect(screen.getByLabelText("feeding.left").props.value).toBe(left);
      expect(screen.getByLabelText("feeding.right").props.value).toBe(right);
    }
  );
});
