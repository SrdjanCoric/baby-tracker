import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import * as Reanimated from "react-native-reanimated";
import { MilestoneToast } from "./MilestoneToast";

jest.mock("@/contexts/theme-context", () => ({
  useTheme: () => ({ isDark: false }),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

describe("MilestoneToast", () => {
  let withTiming: jest.SpyInstance;
  const onDismiss = jest.fn();
  const exitCalls = () =>
    withTiming.mock.calls.filter(([value]) => value === -120);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    withTiming = jest.spyOn(Reanimated, "withTiming");
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function renderToast() {
    return render(
      <MilestoneToast
        visible
        achievementId={"first_solid_food" as never}
        emoji="🥄"
        onDismiss={onDismiss}
      />
    );
  }

  it("stays for 10 seconds, then leaves and clears the achievement once", () => {
    renderToast();

    expect(withTiming).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ duration: 10_000, easing: Reanimated.Easing.linear })
    );
    act(() => {
      jest.advanceTimersByTime(9_999);
    });
    expect(exitCalls()).toHaveLength(0);
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(exitCalls()).toEqual([[-120, { duration: 300 }]]);
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(350);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("closes on tap with the same exit animation and clears the achievement once", () => {
    const screen = renderToast();
    const toast = screen.getByRole("button", {
      name: "achievements.title.first_solid_food achievements.subtitle.first_solid_food",
    });
    expect(toast.props.accessibilityHint).toBe("achievements.tapToDismiss");

    act(() => {
      jest.advanceTimersByTime(2_000);
    });
    fireEvent.press(toast);
    fireEvent.press(toast);

    expect(exitCalls()).toEqual([[-120, { duration: 300 }]]);
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(350);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(20_000);
    });
    expect(exitCalls()).toHaveLength(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
