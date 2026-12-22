import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { usePreventRemove } from "expo-router/react-navigation";
import { clearStaleSidesOnTimeEdit, type StoredPumpingEntry } from "@/services/pumping-storage";
import EditPumpingScreen from "./pumping";

const mockUpdatePumping = jest.fn();
const mockDeletePumping = jest.fn();
const mockReplace = jest.fn();
let mockPumpings: StoredPumpingEntry[] = [];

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
    pumpings: mockPumpings,
    updatePumping: mockUpdatePumping,
    deletePumping: mockDeletePumping,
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
  useLocalSearchParams: () => ({ id: "pumping-1" }),
}));

jest.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));

describe("EditPumpingScreen duration and minutes per side", () => {
  const now = new Date("2026-08-07T12:00:00.000Z");
  const storySession: StoredPumpingEntry = {
    id: "pumping-1",
    babyId: "baby-1",
    side: "right",
    startedAt: "2026-08-07T08:00:00.000Z",
    endedAt: "2026-08-07T08:25:00.000Z",
    durationSeconds: 1200,
    pausedSeconds: 300,
    leftDurationSeconds: 720,
    rightDurationSeconds: 480,
    volumeMl: 120,
    notes: "morning",
    createdAt: "2026-08-07T08:00:00.000Z",
    updatedAt: "2026-08-07T08:25:00.000Z",
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    mockPumpings = [storySession];
    mockUpdatePumping.mockResolvedValue(storySession);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function renderStory(expectedDuration = "20") {
    const screen = render(<EditPumpingScreen />);
    await waitFor(() => expect(shownDuration(screen)).toBe(expectedDuration));
    return screen;
  }

  type Screen = ReturnType<typeof render>;

  // Separate sides show a read-only Duration; both sides at once make it a typed field.
  function shownDuration(screen: Screen) {
    const typed = screen.queryByLabelText("pumping.duration");
    if (typed) return typed.props.value;
    const label: string = screen.getByTestId("duration-minutes-value").props.accessibilityLabel;
    expect(label).toMatch(/^pumping\.duration: \d+ common\.min$/);
    return label.split(": ")[1].split(" ")[0];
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

  function bothAtOnceSwitch(screen: Screen) {
    return screen.getByTestId("both-sides-at-once-switch");
  }

  function flipBothAtOnce(screen: Screen) {
    const toggle = bothAtOnceSwitch(screen);
    fireEvent(toggle, "valueChange", !toggle.props.value);
  }

  function moveStart(screen: Screen, value: Date) {
    fireEvent.press(
      screen.getByRole("button", { name: "pumping.startTime feeding.selectTime" })
    );
    fireEvent(screen.getByTestId("datetime-picker"), "change", {}, value);
    fireEvent.press(screen.getByRole("button", { name: "common.done" }));
  }

  async function savedInput(screen: Screen) {
    fireEvent.press(save(screen));
    await waitFor(() => expect(mockUpdatePumping).toHaveBeenCalledTimes(1));
    return mockUpdatePumping.mock.calls[0][1];
  }

  it("opens an amount-only session with empty fields and retains its side on save", async () => {
    mockPumpings = [{ ...storySession, side: "right", endedAt: undefined, durationSeconds: undefined,
      leftDurationSeconds: undefined, rightDurationSeconds: undefined, pausedSeconds: 0 }];
    const screen = render(<EditPumpingScreen />);
    expect(screen.getByTestId("duration-minutes-value").props.accessibilityLabel).toContain("common.notSet");
    expect(screen.getByLabelText("feeding.left").props.value).toBe("");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("");
    fireEvent.changeText(screen.getByPlaceholderText("feeding.notesPlaceholder"), "changed");
    expect(await savedInput(screen)).toEqual({ notes: "changed" });
  });

  it("requires the amount until a previously untimed session gains a duration", async () => {
    mockPumpings = [{ ...storySession, side: "both", durationSeconds: undefined, endedAt: undefined,
      leftDurationSeconds: undefined, rightDurationSeconds: undefined, pausedSeconds: 0 }];
    const screen = render(<EditPumpingScreen />);
    const duration = screen.getByLabelText("pumping.duration (common.optional)");
    expect(duration.props.value).toBe("");
    fireEvent.changeText(screen.getByDisplayValue("120"), "");
    fireEvent.press(save(screen));
    expect(screen.getByText("validation.volumeRequired")).toBeTruthy();
    expect(mockUpdatePumping).not.toHaveBeenCalled();
    fireEvent.changeText(duration, "15");
    expect(await savedInput(screen)).toMatchObject({ durationSeconds: 900, endedAt: new Date("2026-08-07T08:15:00Z"), volumeMl: null });
  });

  it("shows Start, a read-only Duration, minutes per side, Both sides at once, Amount and Notes in order", async () => {
    const screen = await renderStory();

    expect(screen.getByText("🫙")).toBeTruthy();
    expect(screen.getByLabelText("feeding.left").props.value).toBe("12");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("8");
    expect(screen.queryByLabelText("pumping.duration")).toBeNull();
    expect(bothAtOnceSwitch(screen).props.value).toBe(false);
    expect(
      screen.queryByRole("button", { name: "pumping.endTime feeding.selectTime" })
    ).toBeNull();
    expect(screen.queryByText("pumping.endTime")).toBeNull();
    expect(screen.queryByText("pumping.side")).toBeNull();
    expect(screen.queryByText("feeding.both")).toBeNull();
    expect(screen.getAllByText("feeding.right")).toHaveLength(1);

    const texts = renderedTexts(screen);
    const order = [
      "pumping.startTime",
      "pumping.duration",
      "Minutes per side",
      "feeding.left",
      "feeding.right",
      "feeding.bothSidesAtOnce",
      "pumping.amount",
      "common.notes",
    ].map((text) => texts.indexOf(text));
    expect(order).not.toContain(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("colours the switch and Save in the pumping colour", async () => {
    const screen = await renderStory();

    expect(bothAtOnceSwitch(screen).props.onTintColor).toBe("#7B9BC9");
    expect(save(screen).props.style).toEqual({ backgroundColor: "#7B9BC9" });
  });

  it("shows no paused or ends line for a paused session", async () => {
    const screen = await renderStory();

    expect(screen.queryByText(/Paused|ends/)).toBeNull();
    expect(screen.queryByText(/feeding\.(pausedAndEnds|pausedFor|endsAt)/)).toBeNull();
  });

  it("updates Duration when Right drops from 30 to 20 and saves 20 minutes", async () => {
    mockPumpings = [
      {
        ...storySession,
        durationSeconds: 1800,
        endedAt: "2026-08-07T08:35:00.000Z",
        leftDurationSeconds: undefined,
        rightDurationSeconds: 1800,
      },
    ];
    const screen = await renderStory("30");

    expect(screen.getByLabelText("feeding.left").props.value).toBe("");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("30");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "20");
    expect(shownDuration(screen)).toBe("20");
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        side: "right",
        durationSeconds: 1200,
        leftDurationSeconds: 0,
        rightDurationSeconds: 1200,
        startedAt: new Date("2026-08-07T08:00:00.000Z"),
        endedAt: new Date("2026-08-07T08:25:00.000Z"),
      })
    );
  });

  it("adds a corrected Right into Duration and keeps Left", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.right"), "10");
    expect(shownDuration(screen)).toBe("22");
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        side: "right",
        durationSeconds: 1320,
        leftDurationSeconds: 720,
        rightDurationSeconds: 600,
        endedAt: new Date("2026-08-07T08:27:00.000Z"),
      })
    );
  });

  it("saves a lowered side with End from Start plus Duration plus Paused and keeps the other side", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "7");
    expect(shownDuration(screen)).toBe("15");
    const input = await savedInput(screen);

    expect(input).toEqual({
      side: "right",
      startedAt: new Date("2026-08-07T08:00:00.000Z"),
      endedAt: new Date("2026-08-07T08:20:00.000Z"),
      durationSeconds: 900,
      leftDurationSeconds: 420,
      rightDurationSeconds: 480,
    });
    expect(clearStaleSidesOnTimeEdit(input)).toEqual(input);
  });

  it("keeps an untouched side's exact stored seconds when the other side changes", async () => {
    mockPumpings = [{ ...storySession, leftDurationSeconds: 750 }];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.right"), "10");
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        durationSeconds: 1350,
        leftDurationSeconds: 750,
        rightDurationSeconds: 600,
        endedAt: new Date("2026-08-07T08:27:30.000Z"),
      })
    );
  });

  it("shows the stored Duration and does not block a save when stored sides disagree with it", async () => {
    mockPumpings = [{ ...storySession, durationSeconds: 600, leftDurationSeconds: 720 }];
    const screen = await renderStory("10");

    expect(screen.queryByText(/can't be longer/)).toBeNull();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: false });
  });

  it("treats a re-typed side with a leading zero as unchanged", async () => {
    mockPumpings = [{ ...storySession, durationSeconds: 1230, leftDurationSeconds: 750 }];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "012");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "08");
    expect(shownDuration(screen)).toBe("20");
    fireEvent.changeText(screen.getByPlaceholderText("feeding.notesPlaceholder"), "changed");
    const input = await savedInput(screen);

    expect(input).toEqual(expect.objectContaining({ notes: "changed" }));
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
    expect(screen.getByLabelText("pumping.duration").props.maxLength).toBe(3);
  });

  it("adds both raised sides into Duration and moves End", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "15");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "15");
    expect(shownDuration(screen)).toBe("30");
    expect(save(screen).props.accessibilityState).toEqual({ disabled: false });
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        side: "right",
        durationSeconds: 1800,
        leftDurationSeconds: 900,
        rightDurationSeconds: 900,
        endedAt: new Date("2026-08-07T08:35:00.000Z"),
      })
    );
  });

  it("blocks Save when both sides are cleared", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "");

    expect(screen.getByTestId("duration-minutes-value").props.accessibilityLabel).toContain("common.notSet");
    expect(screen.getByText("validation.durationRequired")).toBeTruthy();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });
    fireEvent.press(save(screen));
    expect(mockUpdatePumping).not.toHaveBeenCalled();
  });

  it("slides the whole session when Start moves, keeping Duration, sides and Paused", async () => {
    const screen = await renderStory();

    moveStart(screen, new Date("2026-08-07T07:30:00.000Z"));

    expect(shownDuration(screen)).toBe("20");
    expect(screen.getByLabelText("feeding.left").props.value).toBe("12");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("8");
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        startedAt: new Date("2026-08-07T07:30:00.000Z"),
        endedAt: new Date("2026-08-07T07:55:00.000Z"),
        durationSeconds: 1200,
        leftDurationSeconds: 720,
        rightDurationSeconds: 480,
      })
    );
    expect(input).not.toHaveProperty("pausedSeconds");
    expect(clearStaleSidesOnTimeEdit(input)).toEqual(input);
  });

  it("lets Duration win over a stored End that disagrees with it", async () => {
    mockPumpings = [{ ...storySession, endedAt: "2026-08-07T08:40:00.000Z" }];
    const screen = await renderStory();

    moveStart(screen, new Date("2026-08-07T07:30:00.000Z"));
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        durationSeconds: 1200,
        endedAt: new Date("2026-08-07T07:55:00.000Z"),
      })
    );
  });

  it("keeps an untouched Duration's exact seconds when Start moves", async () => {
    mockPumpings = [{ ...storySession, durationSeconds: 1230 }];
    const screen = await renderStory();

    moveStart(screen, new Date("2026-08-07T07:30:00.000Z"));
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        durationSeconds: 1230,
        endedAt: new Date("2026-08-07T07:55:30.000Z"),
      })
    );
  });

  it("shows a legacy counted-pause session at its stored length", async () => {
    mockPumpings = [
      {
        ...storySession,
        endedAt: "2026-08-07T08:45:00.000Z",
        durationSeconds: 2700,
        pausedSeconds: 180,
      },
    ];
    const screen = await renderStory("45");

    expect(screen.queryByText(/Paused|ends/)).toBeNull();
  });

  it("keeps a running session clean until a side is edited, then ends it", async () => {
    mockPumpings = [
      {
        ...storySession,
        startedAt: "2026-08-07T11:35:00.000Z",
        endedAt: undefined,
        durationSeconds: 1200,
      },
    ];
    const screen = await renderStory();

    expect(screen.queryByText(/Paused|ends/)).toBeNull();
    expect(jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0]).toBe(false);

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "7");
    expect(jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0]).toBe(true);
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        durationSeconds: 900,
        endedAt: new Date("2026-08-07T11:55:00.000Z"),
      })
    );
  });

  it("does not fabricate an end when only Start changes on a running session", async () => {
    mockPumpings = [
      {
        ...storySession,
        startedAt: "2026-08-07T11:35:00.000Z",
        endedAt: undefined,
        durationSeconds: 1200,
        pausedSeconds: 0,
      },
    ];
    const screen = await renderStory();

    moveStart(screen, new Date("2026-08-07T11:30:00.000Z"));
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({
        startedAt: new Date("2026-08-07T11:30:00.000Z"),
        leftDurationSeconds: 720,
        rightDurationSeconds: 480,
      })
    );
    expect(input).not.toHaveProperty("endedAt");
    expect(input).not.toHaveProperty("durationSeconds");
  });

  it("never touches the side or side minutes on a note-only save", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByPlaceholderText("feeding.notesPlaceholder"), "changed");
    const input = await savedInput(screen);

    expect(input).toEqual({ notes: "changed" });
  });

  it("puts the whole session on the stored side when it has no side minutes", async () => {
    mockPumpings = [
      { ...storySession, leftDurationSeconds: undefined, rightDurationSeconds: 0 },
    ];
    const screen = await renderStory();

    expect(bothAtOnceSwitch(screen).props.value).toBe(false);
    expect(screen.getByLabelText("feeding.left").props.value).toBe("");
    expect(screen.getByLabelText("feeding.right").props.value).toBe("20");
  });

  it("leaves stored times, duration and sides untouched on a volume-only save", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByDisplayValue("120"), "150");
    const input = await savedInput(screen);

    expect(input).toEqual({ volumeMl: 150 });
  });

  it("saves other changes to an imported session above the amount limit", async () => {
    mockPumpings = [{ ...storySession, volumeMl: 1200 }];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByPlaceholderText("feeding.notesPlaceholder"), "changed");

    expect(await savedInput(screen)).toEqual({ notes: "changed" });
  });

  it("allows a side edit when the stored session has no volume", async () => {
    mockPumpings = [{ ...storySession, volumeMl: 0 }];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "7");
    const input = await savedInput(screen);

    expect(input).toEqual(
      expect.objectContaining({ durationSeconds: 900, volumeMl: undefined })
    );
  });

  it("rejects sides that add up to under one minute or over one hour", async () => {
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "53");
    expect(shownDuration(screen)).toBe("61");
    expect(screen.getByText("validation.durationTooLong1h")).toBeTruthy();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "52");
    expect(screen.queryByText("validation.durationTooLong1h")).toBeNull();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: false });

    fireEvent.changeText(screen.getByLabelText("feeding.left"), "0");
    fireEvent.changeText(screen.getByLabelText("feeding.right"), "0");
    expect(screen.getByText("validation.durationMinimum1m")).toBeTruthy();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });
  });

  it("rejects a both-at-once Duration under one minute, over one hour or blank", async () => {
    mockPumpings = [
      { ...storySession, side: "both", leftDurationSeconds: undefined, rightDurationSeconds: undefined },
    ];
    const screen = await renderStory();

    fireEvent.changeText(screen.getByLabelText("pumping.duration"), "61");
    expect(screen.getByText("validation.durationTooLong1h")).toBeTruthy();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });

    fireEvent.changeText(screen.getByLabelText("pumping.duration"), "0");
    expect(screen.getByText("validation.durationMinimum1m")).toBeTruthy();
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });

    fireEvent.changeText(screen.getByLabelText("pumping.duration"), "");
    expect(save(screen).props.accessibilityState).toEqual({ disabled: true });
  });

  it("bounds Start so the session plus its pause ends by now", async () => {
    const screen = await renderStory();

    fireEvent.press(
      screen.getByRole("button", { name: "pumping.startTime feeding.selectDate" })
    );
    expect(screen.getByTestId("datetime-picker").props.maximumDate).toEqual(
      new Date("2026-08-07T11:35:00.000Z")
    );
  });

  describe("both sides at once", () => {
    it("opens an imported both-sides session without side minutes switched on and saves Duration on both sides", async () => {
      mockPumpings = [
        { ...storySession, side: "both", leftDurationSeconds: undefined, rightDurationSeconds: undefined },
      ];
      const screen = await renderStory();

      expect(bothAtOnceSwitch(screen).props.value).toBe(true);
      expect(screen.queryByTestId("duration-minutes-value")).toBeNull();
      expect(screen.queryByLabelText("feeding.left")).toBeNull();
      expect(screen.queryByLabelText("feeding.right")).toBeNull();

      fireEvent.changeText(screen.getByLabelText("pumping.duration"), "15");
      const input = await savedInput(screen);

      expect(input).toEqual(
        expect.objectContaining({
          side: "both",
          durationSeconds: 900,
          leftDurationSeconds: 900,
          rightDurationSeconds: 900,
          endedAt: new Date("2026-08-07T08:20:00.000Z"),
        })
      );
    });

    it("opens a both-sides session whose sides ran one after the other as separate sides", async () => {
      mockPumpings = [
        {
          ...storySession,
          side: "both",
          durationSeconds: 900,
          endedAt: "2026-08-07T08:20:00.000Z",
          leftDurationSeconds: 600,
          rightDurationSeconds: 300,
        },
      ];
      const screen = await renderStory("15");

      expect(bothAtOnceSwitch(screen).props.value).toBe(false);
      expect(screen.queryByLabelText("pumping.duration")).toBeNull();
      expect(screen.getByLabelText("feeding.left").props.value).toBe("10");
      expect(screen.getByLabelText("feeding.right").props.value).toBe("5");
    });

    it("keeps the total when the switch is flipped on and off", async () => {
      const screen = await renderStory();

      flipBothAtOnce(screen);
      expect(bothAtOnceSwitch(screen).props.value).toBe(true);
      expect(screen.getByLabelText("pumping.duration").props.value).toBe("20");
      expect(screen.queryByLabelText("feeding.left")).toBeNull();

      flipBothAtOnce(screen);
      expect(bothAtOnceSwitch(screen).props.value).toBe(false);
      expect(shownDuration(screen)).toBe("20");
      expect(screen.getByLabelText("feeding.left").props.value).toBe("20");
      expect(screen.getByLabelText("feeding.right").props.value).toBe("");
    });

    it("saves the kept total on both sides when switched on", async () => {
      const screen = await renderStory();

      flipBothAtOnce(screen);
      const input = await savedInput(screen);

      expect(input).toEqual(
        expect.objectContaining({
          side: "both",
          leftDurationSeconds: 1200,
          rightDurationSeconds: 1200,
        })
      );
      expect(input).not.toHaveProperty("startedAt");
      expect(input).not.toHaveProperty("durationSeconds");
    });
  });

  describe("with an overlapping record", () => {
    const overlap: StoredPumpingEntry = {
      ...storySession,
      id: "pumping-2",
      startedAt: "2026-08-07T08:40:00.000Z",
      endedAt: "2026-08-07T09:00:00.000Z",
    };

    beforeEach(() => {
      mockPumpings = [storySession, overlap];
    });

    it("cancels a side edit that overlaps another record", async () => {
      const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      const screen = await renderStory();

      fireEvent.changeText(screen.getByLabelText("feeding.right"), "28");
      fireEvent.press(save(screen));

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      await act(async () => alertSpy.mock.calls[0][2]?.[0]?.onPress?.());
      expect(mockUpdatePumping).not.toHaveBeenCalled();
    });

    it("continues through the warning and keeps the other record", async () => {
      const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      const screen = await renderStory();

      fireEvent.changeText(screen.getByLabelText("feeding.right"), "28");
      fireEvent.press(save(screen));

      await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
      await act(async () => alertSpy.mock.calls[0][2]?.[1]?.onPress?.());
      await waitFor(() => expect(mockUpdatePumping).toHaveBeenCalledTimes(1));
      expect(mockUpdatePumping).toHaveBeenCalledWith(
        "pumping-1",
        expect.objectContaining({
          startedAt: new Date("2026-08-07T08:00:00.000Z"),
          endedAt: new Date("2026-08-07T08:45:00.000Z"),
          durationSeconds: 2400,
        })
      );
    });
  });
});
