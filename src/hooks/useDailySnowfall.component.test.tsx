import { act, renderHook } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Reanimated from "react-native-reanimated";
import { useDailySnowfall } from "./useDailySnowfall";

const settle = async (ms = 2000) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

describe("useDailySnowfall", () => {
  let zone: jest.SpyInstance;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 26, 12));
    await AsyncStorage.clear();
    const options = Intl.DateTimeFormat().resolvedOptions();
    zone = jest
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ ...options, timeZone: "Europe/Belgrade" });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  const start = async (canPlay = true) => {
    const hook = renderHook(
      (props: { canPlay: boolean }) => useDailySnowfall(props.canPlay),
      { initialProps: { canPlay } }
    );
    await settle();
    return hook;
  };

  it("snows once a day and again the next day", async () => {
    const first = await start();
    expect(first.result.current.isSnowing).toBe(true);
    act(() => first.result.current.endSnowfall());
    expect(first.result.current.isSnowing).toBe(false);
    first.unmount();

    const second = await start();
    expect(second.result.current.isSnowing).toBe(false);
    second.unmount();

    jest.setSystemTime(new Date(2026, 11, 27, 12));
    expect((await start()).result.current.isSnowing).toBe(true);
  });

  it("stops when a timer starts and does not resume that day", async () => {
    const { result, rerender } = await start();
    expect(result.current.isSnowing).toBe(true);
    rerender({ canPlay: false });
    expect(result.current.isSnowing).toBe(false);
    rerender({ canPlay: true });
    await settle();
    expect(result.current.isSnowing).toBe(false);
  });

  it("waits while a timer runs and keeps the day's snow for later", async () => {
    const { result, rerender } = await start(false);
    expect(result.current.isSnowing).toBe(false);
    rerender({ canPlay: true });
    await settle();
    expect(result.current.isSnowing).toBe(true);
  });

  it("stays off at night, after the season, in summer countries and with Reduce Motion", async () => {
    jest.setSystemTime(new Date(2026, 11, 26, 3));
    expect((await start()).result.current.isSnowing).toBe(false);

    jest.setSystemTime(new Date(2027, 0, 2, 12));
    expect((await start()).result.current.isSnowing).toBe(false);

    jest.setSystemTime(new Date(2026, 11, 26, 12));
    zone.mockReturnValue({ timeZone: "Australia/Sydney" });
    expect((await start()).result.current.isSnowing).toBe(false);

    zone.mockReturnValue({ timeZone: "Europe/Belgrade" });
    jest.spyOn(Reanimated, "useReducedMotion").mockReturnValue(true);
    expect((await start()).result.current.isSnowing).toBe(false);
  });
});
