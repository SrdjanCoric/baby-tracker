import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, Modal, Platform } from "react-native";
import { LongTimerQuestion } from "@/components/LongTimerQuestion";
import {
  closeLongTimerQuestions,
  getCurrentLongTimerQuestion,
  openLongTimerQuestion,
  type LongTimerQuestion as Question,
} from "@/services/long-timer-questions";

jest.mock("react-native-screens", () => ({
  FullWindowOverlay: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: View };
});
jest.mock("react-native-date-picker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: View };
});
jest.mock("@/contexts/time-format-context", () => ({
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

const HOUR = 60 * 60 * 1000;
const STARTED_AT = new Date("2026-03-10T08:00:00.000Z");

const apply = jest.fn(async () => undefined);
const onLeft = jest.fn();

function ask(hours: number, change: Partial<Question> = {}) {
  act(() => {
    openLongTimerQuestion({
      timerInstanceId: "timer-1",
      activityId: "activity-1",
      activityType: "sleep",
      babyId: "baby-1",
      timer: { startTime: STARTED_AT, isPaused: false, totalPausedMs: 0 },
      stoppedAt: new Date(STARTED_AT.getTime() + hours * HOUR),
      stoppedElsewhere: false,
      getRecords: () => [],
      apply,
      onLeft,
      ...change,
    });
  });
}

const press = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name }));
  });
};

const pickEnd = (end: Date) =>
  act(() => {
    screen
      .getByTestId("long-timer-end-picker")
      .props.onChange({ type: "set" }, end);
  });

describe("LongTimerQuestion", () => {
  const originalOS = Platform.OS;
  let alert: jest.SpyInstance;

  beforeEach(() => {
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    apply.mockReset().mockResolvedValue(undefined);
    onLeft.mockReset();
    render(<LongTimerQuestion />);
  });

  afterEach(() => {
    act(() => closeLongTimerQuestions("sleep", "baby-1"));
    act(() => closeLongTimerQuestions("feeding", "baby-1"));
    jest.restoreAllMocks();
    Object.defineProperty(Platform, "OS", { value: originalOS, configurable: true });
  });

  it("offers all three choices for a 20-hour sleep", async () => {
    ask(20);
    expect(screen.getByText("longTimer.sleep")).toBeTruthy();
    expect(screen.getByRole("button", { name: "longTimer.chooseEnd" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "common.discard" })).toBeTruthy();
    await press("longTimer.correct");
    expect(apply).toHaveBeenCalledWith({ type: "correct" });
    expect(screen.queryByTestId("long-timer-question")).toBeNull();
  });

  it("does not offer to save a sleep over 24 hours as it is", () => {
    ask(41);
    expect(screen.queryByRole("button", { name: "longTimer.correct" })).toBeNull();
    expect(screen.getByRole("button", { name: "longTimer.chooseEnd" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "common.discard" })).toBeTruthy();
  });

  it("does not offer to save a 5-hour feed as it is", () => {
    ask(5, { activityType: "feeding" });
    expect(screen.getByText("longTimer.feeding")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "longTimer.correct" })).toBeNull();
  });

  it("saves only after an end time was picked", async () => {
    ask(41);
    await press("longTimer.chooseEnd");
    const picker = screen.getByTestId("long-timer-end-picker").props;
    expect(picker.minimumDate).toEqual(new Date(STARTED_AT.getTime() + 60_000));
    expect(picker.maximumDate).toEqual(new Date(STARTED_AT.getTime() + 24 * HOUR));
    await press("common.save");
    expect(apply).not.toHaveBeenCalled();

    const endTime = new Date(STARTED_AT.getTime() + 2 * HOUR);
    pickEnd(endTime);
    await press("common.save");
    expect(apply).toHaveBeenCalledWith({ type: "end", endTime });
  });

  it.each([
    ["before the start", -1, "validation.endTimeBeforeStart"],
    ["after the stop", 42, "validation.endTimeNotInFuture"],
    ["over the limit for manual entry", 25, "validation.durationTooLong24h"],
  ])("refuses an end %s", async (_name, hours, error) => {
    ask(41);
    await press("longTimer.chooseEnd");
    pickEnd(new Date(STARTED_AT.getTime() + hours * HOUR));
    expect(screen.getByText(error)).toBeTruthy();
    await press("common.save");
    expect(apply).not.toHaveBeenCalled();
  });

  it("warns about an overlap and saves only when the parent goes on", async () => {
    ask(41, {
      getRecords: () => [
        {
          id: "other",
          babyId: "baby-1",
          type: "nap",
          startedAt: new Date(STARTED_AT.getTime() + HOUR).toISOString(),
          endedAt: new Date(STARTED_AT.getTime() + 3 * HOUR).toISOString(),
        },
      ],
    });
    await press("longTimer.chooseEnd");
    pickEnd(new Date(STARTED_AT.getTime() + 2 * HOUR));
    await press("common.save");
    expect(alert).toHaveBeenCalledWith(
      "duplicateDetection.sleepOverlapTitle",
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
    await act(async () => alert.mock.calls[0][2][0].onPress());
    expect(apply).not.toHaveBeenCalled();

    await press("common.save");
    await act(async () => alert.mock.calls[1][2][1].onPress());
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("confirms before it discards", async () => {
    ask(41);
    await press("common.discard");
    expect(apply).not.toHaveBeenCalled();
    expect(alert.mock.calls[0][0]).toBe("sleep.discardTimerTitle");
    await act(async () => alert.mock.calls[0][2][1].onPress());
    expect(apply).toHaveBeenCalledWith({ type: "discard" });
  });

  it("lets the parent keep a timer that is still running", async () => {
    ask(41);
    await press("common.keepTiming");
    expect(onLeft).toHaveBeenCalledTimes(1);
    expect(getCurrentLongTimerQuestion()).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("cannot be put off after a stop outside the app until a save fails", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    apply.mockRejectedValueOnce(new Error("disk full"));
    ask(20, { stoppedElsewhere: true });
    expect(screen.queryByTestId("long-timer-leave")).toBeNull();

    await press("longTimer.correct");
    expect(alert).toHaveBeenCalledWith("common.error", "Something went wrong");
    expect(screen.getByTestId("long-timer-question")).toBeTruthy();
    await press("common.close");
    expect(onLeft).toHaveBeenCalledTimes(1);
  });

  describe("on Android", () => {
    const pressBack = () =>
      act(() => screen.UNSAFE_getByType(Modal).props.onRequestClose());

    beforeEach(() => {
      Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    });

    it("goes back from the time picker, then keeps the timer running", async () => {
      ask(41);
      await press("longTimer.chooseEnd");
      expect(screen.getByTestId("bounded-android-datetime-picker")).toBeTruthy();
      pressBack();
      expect(screen.getByRole("button", { name: "longTimer.chooseEnd" })).toBeTruthy();
      expect(onLeft).not.toHaveBeenCalled();
      pressBack();
      expect(onLeft).toHaveBeenCalledTimes(1);
    });

    it("does not skip a timer that was stopped elsewhere", () => {
      ask(41, { stoppedElsewhere: true });
      pressBack();
      expect(onLeft).not.toHaveBeenCalled();
      expect(screen.getByTestId("long-timer-question")).toBeTruthy();
    });
  });
});
