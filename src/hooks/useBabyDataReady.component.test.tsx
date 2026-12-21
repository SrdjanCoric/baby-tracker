import React from "react";
import { act, render } from "@testing-library/react-native";
import { BABY_SWITCH_LOADING_LIMIT_MS, useIsSwitchingBaby } from "./useBabyDataReady";

type Binding = { babyId: string | null; status: "loading" | "ready" | "error" };

let mockSelectedBabyId: string | null = null;
let mockBinding: Binding = { babyId: null, status: "loading" };
let mockGrowthLoading = true;
let mockHealthLoading = true;
let mockUser: { id: string; householdId?: string } | null = null;

jest.mock("@/contexts", () => ({
  useAuth: () => ({ user: mockUser }),
  useBaby: () => ({ selectedBaby: mockSelectedBabyId ? { id: mockSelectedBabyId } : null }),
  useFeeding: () => ({ babyBinding: mockBinding }),
  useSleep: () => ({ babyBinding: mockBinding }),
  useDiaper: () => ({ babyBinding: mockBinding }),
  usePumping: () => ({ babyBinding: mockBinding }),
  useTummyTime: () => ({ babyBinding: mockBinding }),
  useGrowth: () => ({ isLoading: mockGrowthLoading }),
  useHealth: () => ({ isLoading: mockHealthLoading }),
}));

const shown: boolean[] = [];

function Probe() {
  shown.push(useIsSwitchingBaby());
  return null;
}

function setBaby(babyId: string | null) {
  mockSelectedBabyId = babyId;
}

function setLoading(babyId: string | null) {
  mockBinding = { babyId, status: "loading" };
  mockGrowthLoading = true;
  mockHealthLoading = true;
}

function setLoaded(babyId: string) {
  mockBinding = { babyId, status: "ready" };
  mockGrowthLoading = false;
  mockHealthLoading = false;
}

describe("useIsSwitchingBaby", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    shown.length = 0;
    mockUser = null;
    setBaby(null);
    setLoading(null);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("never shows on the first load or when the one baby reloads", () => {
    const view = render(<Probe />);
    setBaby("baby-a");
    view.rerender(<Probe />);
    setLoaded("baby-a");
    view.rerender(<Probe />);

    // The same baby reloads, as after a pull to refresh or a household update.
    setLoading("baby-a");
    view.rerender(<Probe />);
    setLoaded("baby-a");
    view.rerender(<Probe />);

    expect(shown.every((value) => value === false)).toBe(true);
  });

  it("shows from the switch until the new baby's data has loaded", () => {
    setBaby("baby-a");
    setLoaded("baby-a");
    const view = render(<Probe />);
    expect(shown.at(-1)).toBe(false);

    // First render after the switch: providers still report the previous baby.
    setBaby("baby-b");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(true);

    setLoading("baby-b");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(true);

    setLoaded("baby-b");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(false);
  });

  it("waits for growth and health too", () => {
    setBaby("baby-a");
    setLoaded("baby-a");
    const view = render(<Probe />);

    setBaby("baby-b");
    mockBinding = { babyId: "baby-b", status: "ready" };
    mockGrowthLoading = false;
    mockHealthLoading = true;
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(true);

    mockHealthLoading = false;
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(false);
  });

  it("treats a failed load as finished", () => {
    setBaby("baby-a");
    setLoaded("baby-a");
    const view = render(<Probe />);

    setBaby("baby-b");
    mockBinding = { babyId: "baby-b", status: "error" };
    mockGrowthLoading = false;
    mockHealthLoading = false;
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(false);
  });

  it("gives up after the time limit so a stuck load never hides the screen", () => {
    setBaby("baby-a");
    setLoaded("baby-a");
    const view = render(<Probe />);

    setBaby("baby-b");
    setLoading("baby-b");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(true);

    act(() => {
      jest.advanceTimersByTime(BABY_SWITCH_LOADING_LIMIT_MS - 1);
    });
    expect(shown.at(-1)).toBe(true);

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(shown.at(-1)).toBe(false);
  });

  it("shows again on the next switch after a switch that timed out", () => {
    setBaby("baby-a");
    setLoaded("baby-a");
    const view = render(<Probe />);
    setBaby("baby-b");
    setLoading("baby-b");
    view.rerender(<Probe />);
    act(() => {
      jest.advanceTimersByTime(BABY_SWITCH_LOADING_LIMIT_MS);
    });
    expect(shown.at(-1)).toBe(false);

    setBaby("baby-a");
    setLoading("baby-a");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(true);
  });

  it("does not show when a guest signs up and the baby moves to the account", () => {
    setBaby("guest-baby");
    setLoaded("guest-baby");
    const view = render(<Probe />);

    mockUser = { id: "user-1", householdId: "household-1" };
    setBaby("account-baby");
    setLoading("account-baby");
    view.rerender(<Probe />);
    setLoaded("account-baby");
    view.rerender(<Probe />);

    expect(shown.every((value) => value === false)).toBe(true);
  });

  it("does not show for a new baby added after the only baby was removed", () => {
    setBaby("baby-a");
    setLoaded("baby-a");
    const view = render(<Probe />);
    setBaby(null);
    setLoading(null);
    view.rerender(<Probe />);

    setBaby("baby-new");
    view.rerender(<Probe />);

    expect(shown.every((value) => value === false)).toBe(true);
  });

  it("keeps showing when the user switches back before the other baby has loaded", () => {
    setBaby("baby-a");
    setLoaded("baby-a");
    const view = render(<Probe />);

    setBaby("baby-b");
    setLoading("baby-b");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(true);

    // Back to the first baby, whose data was cleared and is loading again.
    setBaby("baby-a");
    setLoading("baby-a");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(true);

    setLoaded("baby-a");
    view.rerender(<Probe />);
    expect(shown.at(-1)).toBe(false);
  });
});
