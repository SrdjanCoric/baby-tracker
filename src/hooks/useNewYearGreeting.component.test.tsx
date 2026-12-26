import { act, renderHook } from "@testing-library/react-native";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useNewYearGreeting } from "./useNewYearGreeting";

let changeAppState: (state: string) => void;

const advance = async (ms = 2500) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

const open = async (props = { canShow: true, isPreempted: false }) => {
  const hook = renderHook((current: typeof props) => useNewYearGreeting(current), {
    initialProps: props,
  });
  await advance();
  return hook;
};

const reopen = async () => {
  act(() => changeAppState("background"));
  act(() => changeAppState("active"));
  await advance();
};

describe("useNewYearGreeting", () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2027, 0, 1, 9));
    await AsyncStorage.clear();
    jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
      changeAppState = listener as (state: string) => void;
      return { remove: jest.fn() } as never;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("shows the phone's year once, and the next year's a year later", async () => {
    const { result } = await open();
    expect(result.current).toMatchObject({ isVisible: true, year: 2027 });
    act(() => result.current.dismiss());
    expect(result.current).toMatchObject({ isVisible: false, isPending: false });

    await reopen();
    expect(result.current.isVisible).toBe(false);

    jest.setSystemTime(new Date(2028, 0, 1, 9));
    await reopen();
    expect(result.current).toMatchObject({ isVisible: true, year: 2028 });
  });

  it("shows on 2 January to a parent who did not open the app on the 1st", async () => {
    jest.setSystemTime(new Date(2027, 0, 2, 9));
    expect((await open()).result.current).toMatchObject({ isVisible: true, year: 2027 });
  });

  it("does not show on 2 January again after 1 January, but does the next year", async () => {
    const first = await open();
    expect(first.result.current.isVisible).toBe(true);
    first.unmount();

    jest.setSystemTime(new Date(2027, 0, 2, 9));
    const second = await open();
    expect(second.result.current.isVisible).toBe(false);
    second.unmount();

    jest.setSystemTime(new Date(2028, 0, 2, 9));
    expect((await open()).result.current).toMatchObject({ isVisible: true, year: 2028 });
  });

  it("does not repeat after the app is closed without dismissing it", async () => {
    const first = await open();
    expect(first.result.current.isVisible).toBe(true);
    first.unmount();
    expect((await open()).result.current.isVisible).toBe(false);
  });

  it.each([
    ["before 08:00", new Date(2027, 0, 1, 7, 30)],
    ["from 20:00", new Date(2027, 0, 1, 20)],
    ["on 31 December", new Date(2026, 11, 31, 12)],
    ["on 3 January", new Date(2027, 0, 3, 12)],
  ])("stays away %s", async (_label, date) => {
    jest.setSystemTime(date);
    const { result } = await open();
    expect(result.current).toMatchObject({ isVisible: false, isPending: false });
  });

  it("gives way to a birthday message and shows on the next open", async () => {
    const { result, rerender } = await open({ canShow: true, isPreempted: true });
    rerender({ canShow: true, isPreempted: false });
    await advance();
    expect(result.current.isVisible).toBe(false);

    await reopen();
    expect(result.current.isVisible).toBe(true);
  });

  it("does not appear when a timer stops long after opening, only on the next open", async () => {
    const { result, rerender } = await open({ canShow: false, isPreempted: false });
    await advance(20000);
    rerender({ canShow: true, isPreempted: false });
    await advance();
    expect(result.current.isVisible).toBe(false);

    await reopen();
    expect(result.current.isVisible).toBe(true);
  });
});
