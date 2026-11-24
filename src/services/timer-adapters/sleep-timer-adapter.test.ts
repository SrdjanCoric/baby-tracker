import { describe, expect, it, vi } from "vitest";
import { createFeedingTimerAdapter } from "./feeding-timer-adapter";
import { createPumpingTimerAdapter } from "./pumping-timer-adapter";
import { createSleepTimerAdapter } from "./sleep-timer-adapter";
import { createTummyTimeTimerAdapter } from "./tummy-time-timer-adapter";

vi.mock("../live-activity-service", () => ({}));
vi.mock("../active-timer-service", () => ({}));
vi.mock("../timer-conflict-notice", () => ({}));
vi.mock("../timer-completion-service", () => ({}));
vi.mock("../timer-lock-reconciliation", () => ({}));
vi.mock("../timer-stop-coordinator", () => ({}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  },
}));
vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
  NativeModules: {},
  Platform: { OS: "ios", Version: "18" },
}));

describe("sleep timer adapter", () => {
  const resolveMorningClassification = vi.fn(
    (_startedAt: string, stored: "confirmed_first_nap" | null | undefined) =>
      stored ?? "unresolved"
  );

  function createAdapter() {
    return createSleepTimerAdapter({
      babyId: "baby-1",
      resolveMorningClassification,
      dispatchRestoreTimer: vi.fn(),
      dayStartHour: 7,
      dayEndHour: 20,
    });
  }

  it.each([
    ["first nap answer", "night", "confirmed_first_nap", [6, 19, 40], [7, 6, 30], "nap"],
    ["back to sleep answer", "nap", "confirmed_night_continuation", [6, 5, 55], [6, 8, 21], "night"],
    ["bedtime guessed as a nap from its start hour", "nap", "automatic", [5, 19, 40], [6, 6, 30], "night"],
    ["daytime sleep guessed as night", "night", "automatic", [5, 13, 0], [5, 14, 0], "nap"],
    ["unanswered morning sleep", "nap", "unresolved", [6, 5, 55], [6, 6, 40], "night"],
    // 05:40 to 08:30 is mostly daytime, but no question was needed: the night carried on.
    ["automatic morning resettle that runs past day start", "nap", "automatic", [6, 5, 40], [6, 8, 30], "night"],
    // Starts at day start, outside the morning window, so the clock decides.
    ["automatic sleep right at day start", "night", "automatic", [6, 7, 0], [6, 8, 0], "nap"],
    ["unanswered morning sleep that runs past day start", "night", "unresolved", [6, 5, 40], [6, 8, 30], "nap"],
  ] as const)(
    "decides the saved type at stop: %s",
    (_name, guessedType, morningClassification, start, end, expectedType) => {
      const record = createAdapter().buildRecord(
        new Date(2026, 7, start[0], start[1], start[2]),
        new Date(2026, 7, end[0], end[1], end[2]),
        {
          timerInstanceId: "timer-1",
          activityId: "activity-1",
          type: guessedType,
          isPaused: false,
          totalPausedMs: 0,
          morningClassification,
          morningClassificationVersion: 1,
        }
      );

      expect(record.type).toBe(expectedType);
    }
  );

  it("counts a resumed pause in the classified sleep span", () => {
    const adapter = createAdapter();
    const startedAt = new Date("2026-08-05T12:00:00.000Z");
    const endedAt = new Date("2026-08-05T12:02:03.999Z");

    expect(
      adapter.buildRecord(startedAt, endedAt, {
        timerInstanceId: "timer-1",
        activityId: "activity-1",
        type: "night",
        isPaused: false,
        totalPausedMs: 3_000,
        morningClassification: "confirmed_first_nap",
        morningClassificationVersion: 4,
      })
    ).toEqual({
      id: "activity-1",
      babyId: "baby-1",
      type: "nap",
      startedAt,
      endedAt,
      durationSeconds: 123,
      morningClassification: "confirmed_first_nap",
      morningClassificationVersion: 4,
    });
  });

  it("round-trips every current sleep timer-data field", () => {
    const adapter = createAdapter();
    const payload = {
      timerInstanceId: "timer-1",
      activityId: "activity-1",
      type: "nap" as const,
      isPaused: true,
      totalPausedMs: 45_000,
      morningClassification: "confirmed_first_nap" as const,
      morningClassificationVersion: 4,
    };

    const encoded = adapter.timerDataCodec.encode(payload);

    expect(encoded).toEqual(payload);
    expect(
      adapter.timerDataCodec.decode(encoded, "2026-08-05T12:00:00.000Z")
    ).toEqual(payload);
    expect(encoded).not.toHaveProperty("pausedAt");
  });

  it("drops an invalid restored pause timestamp", () => {
    const dispatchRestoreTimer = vi.fn();
    const adapter = createSleepTimerAdapter({
      babyId: "baby-1",
      resolveMorningClassification,
      dispatchRestoreTimer,
    });

    adapter.dispatchRestoreTimer({
      startedAt: new Date("2026-08-05T12:00:00.000Z"),
      lockState: "owned",
      timerInstanceId: "timer-1",
      activityId: "activity-1",
      payload: {
        timerInstanceId: "timer-1",
        activityId: "activity-1",
        type: "nap",
        isPaused: true,
        totalPausedMs: 45_000,
        pausedAt: "not-a-date",
        morningClassification: "confirmed_first_nap",
        morningClassificationVersion: 4,
      },
    });

    expect(dispatchRestoreTimer).toHaveBeenCalledWith(
      expect.objectContaining({ pausedAt: undefined })
    );
  });

  it("dispatches every restored sleep timer field", () => {
    const dispatchRestoreTimer = vi.fn();
    const adapter = createSleepTimerAdapter({
      babyId: "baby-1",
      resolveMorningClassification,
      dispatchRestoreTimer,
    });
    const startedAt = new Date("2026-08-05T12:00:00.000Z");
    const pausedAt = "2026-08-05T12:00:45.000Z";

    adapter.dispatchRestoreTimer({
      startedAt,
      lockState: "owned",
      timerInstanceId: "timer-1",
      activityId: "activity-1",
      payload: {
        timerInstanceId: "timer-1",
        activityId: "activity-1",
        type: "night",
        isPaused: true,
        totalPausedMs: 45_000,
        pausedAt,
        morningClassification: "confirmed_night_continuation",
        morningClassificationVersion: 4,
      },
    });

    expect(dispatchRestoreTimer).toHaveBeenCalledWith({
      isRunning: true,
      isPaused: true,
      lockState: "owned",
      startTime: startedAt,
      timerInstanceId: "timer-1",
      activityId: "activity-1",
      sleepType: "night",
      totalPausedMs: 45_000,
      pausedAt: new Date(pausedAt),
      morningClassification: "confirmed_night_continuation",
      morningClassificationVersion: 4,
    });
  });

  it("matches only sleeps starting within 5000 ms of the lock", () => {
    const adapter = createAdapter();
    const lockStartedAt = "2026-08-05T12:00:00.000Z";

    expect(
      adapter.alreadyStopped?.(lockStartedAt, [
        { id: "near", startedAt: "2026-08-05T12:00:04.999Z" },
      ])
    ).toBe(true);
    expect(
      adapter.alreadyStopped?.(lockStartedAt, [
        { id: "boundary", startedAt: "2026-08-05T12:00:05.000Z" },
      ])
    ).toBe(false);
  });

  it("is the only timer adapter with the proximity completion rule", () => {
    const options = { babyId: "baby-1", dispatchRestoreTimer: vi.fn() };

    expect(createPumpingTimerAdapter(options).alreadyStopped).toBeUndefined();
    expect(createFeedingTimerAdapter(options).alreadyStopped).toBeUndefined();
    expect(createTummyTimeTimerAdapter(options).alreadyStopped).toBeUndefined();
  });
});
