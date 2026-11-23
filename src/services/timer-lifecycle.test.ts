import { TimerAccessUnavailableError } from "./timer-access-error";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  syncObservedOwnedTimerLock,
  editRunningTimerStartTime,
  restoreTimerLifecycle,
  stopRemoteTimerLifecycle,
  type TimerLifecycleAdapter,
  type TimerLifecycleActiveTimer,
} from "./timer-lifecycle";
import {
  acceptTimerCompletion,
  isTimerCompletionSecured,
  resolveTimerIdentity,
} from "./timer-completion-service";
import { reconcileTimerLock } from "./timer-lock-reconciliation";
import { readPendingTimerStop } from "./timer-stop-coordinator";
import { createSleepTimerAdapter } from "./timer-adapters/sleep-timer-adapter";
import type { ActiveSleepTimerData } from "./sleep-storage";
import {
  endLiveActivityByType,
  endTimerLiveActivity,
  startTimerLiveActivity,
  syncTimerLiveActivityPause,
} from "./live-activity-service";
import {
  getActiveTimerLock,
  queuePendingLockRelease,
  releaseTimerLock,
  queuePendingTimerStartEdit,
  releaseTimerLockDurably,
  updateTimerStartTime,
} from "./active-timer-service";

vi.mock("./live-activity-service", () => ({
  endLiveActivityByType: vi.fn(),
  endTimerLiveActivity: vi.fn(),
  isLiveActivityRunningWithTimeout: vi.fn(),
  startTimerLiveActivity: vi.fn(),
  bindTimerLiveActivity: vi.fn(),
  syncTimerLiveActivityPause: vi.fn(),
}));

vi.mock("./active-timer-service", () => ({
  hasPendingLockRelease: vi.fn().mockResolvedValue(false),
  findActiveTimerLock: vi.fn(
    (snapshot: Array<{ activityType: string }>, activityType: string) =>
      snapshot.find((lock) => lock.activityType === activityType) ?? null
  ),
  getActiveTimerLock: vi.fn(),
  isRetryableTimerWriteError: vi.fn(
    (error: unknown) => error instanceof TypeError
  ),
  queuePendingLockRelease: vi.fn(),
  queuePendingTimerStartEdit: vi.fn(),
  releaseTimerLock: vi.fn(),
  releaseTimerLockDurably: vi.fn(),
  updateTimerStartTime: vi.fn(),
}));

vi.mock("./timer-conflict-notice", () => ({
  showTimerConflictNotice: vi.fn(),
}));

vi.mock("./timer-completion-service", () => ({
  acceptTimerCompletion: vi.fn(),
  discardTimerCompletion: vi.fn(),
  isTimerCompletionSecured: vi.fn(),
  markTimerCompletionDurable: vi.fn(),
  resolveTimerIdentity: vi.fn(),
}));

vi.mock("./timer-lock-reconciliation", () => ({
  reconcileTimerLock: vi.fn(),
}));

vi.mock("./timer-stop-coordinator", () => ({
  isPendingStopForTimer: vi.fn(() => false),
  isTimerRestoreObsolete: vi.fn(
    (versionAtStart: number, currentVersion: number, isStopping: boolean) =>
      isStopping || currentVersion !== versionAtStart
  ),
  readPendingTimerStop: vi.fn(),
}));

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

interface TestPayload {
  isPaused: boolean;
  totalPausedMs: number;
}

interface TestActiveTimer extends TimerLifecycleActiveTimer {
  isPaused: boolean;
  totalPausedMs: number;
}

describe("editRunningTimerStartTime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(endLiveActivityByType).mockResolvedValue(false);
  });

  it("writes, persists, updates provider state, and re-anchors the Live Activity", async () => {
    const events: string[] = [];
    const oldStart = "2026-08-06T08:00:00.000Z";
    const newStart = new Date("2026-08-06T07:30:00.000Z");
    const activeTimer: TestActiveTimer = {
      startedAt: oldStart,
      isPaused: false,
      totalPausedMs: 0,
      lockState: "owned",
      liveActivityId: "live-old",
      timerInstanceId: "timer-1",
      activityId: "record-1",
    };
    const setActiveTimer = vi.fn(async () => {
      events.push("persist");
    });
    const dispatchEditedStart = vi.fn(() => {
      events.push("dispatch");
    });
    const encodedTimerData = {
      timerInstanceId: "timer-1",
      activityId: "record-1",
      isPaused: false,
      totalPausedMs: 0,
      effectiveStartTime: oldStart,
    };
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => encodedTimerData),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(updateTimerStartTime).mockImplementation(async () => {
      events.push("write");
      return true;
    });
    vi.mocked(endTimerLiveActivity).mockImplementation(async () => {
      events.push("end");
      return true;
    });
    vi.mocked(startTimerLiveActivity).mockImplementation(async () => {
      events.push("start");
      return "live-new";
    });
    const liveActivityIdRef = { current: "live-old" as string | null };

    await editRunningTimerStartTime({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      userId: "user-1",
      activeTimer,
      payload: { isPaused: false, totalPausedMs: 0 },
      startedAt: newStart,
      liveActivityIdRef,
      dispatchEditedStart,
    });

    expect(events).toEqual(["write", "end", "start", "persist", "dispatch"]);
    expect(updateTimerStartTime).toHaveBeenCalledWith(
      "baby-1",
      "sleep",
      "user-1",
      newStart,
      {
        ...encodedTimerData,
        effectiveStartTime: newStart.toISOString(),
      }
    );
    expect(endTimerLiveActivity).toHaveBeenCalledWith("live-old");
    expect(startTimerLiveActivity).toHaveBeenCalledWith(
      "sleep",
      "Baby",
      "nap",
      newStart,
      { babyId: "baby-1", timerInstanceId: "timer-1", userId: "user-1" }
    );
    expect(setActiveTimer).toHaveBeenCalledWith(
      "baby-1",
      expect.objectContaining({
        startedAt: newStart.toISOString(),
        liveActivityId: "live-new",
      })
    );
    expect(dispatchEditedStart).toHaveBeenCalledWith(newStart);
    expect(liveActivityIdRef.current).toBe("live-new");
  });

  it.each([
    [
      "paused",
      { isPaused: true, pausedAt: "2026-08-06T08:30:00.000Z", totalPausedMs: 10 * 60 * 1000 },
      { isPaused: true, pausedAt: new Date("2026-08-06T08:30:00.000Z"), totalPausedMs: 10 * 60 * 1000 },
    ],
    [
      "running",
      { isPaused: false, totalPausedMs: 10 * 60 * 1000 },
      { isPaused: false, pausedAt: undefined, totalPausedMs: 10 * 60 * 1000 },
    ],
  ] as const)(
    "re-anchors a %s pumping Live Activity at what a stop would save after a start edit",
    async (_state, payload, expectedTimer) => {
      const newStart = new Date("2026-08-06T07:30:00.000Z");
      const adapter: TimerLifecycleAdapter<
        TestPayload & { pausedAt?: string },
        TestActiveTimer,
        { id: string },
        { id: string }
      > = {
        activityType: "pumping",
        discardsShortSessions: false,
        storage: {
          getActiveTimer: vi.fn(),
          setActiveTimer: vi.fn(),
          clearActiveTimer: vi.fn(),
          getRecordById: vi.fn(),
        },
        timerDataCodec: {
          encode: vi.fn(() => ({})),
          decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
          fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        },
        buildRecord: vi.fn(() => ({ id: "record-1" })),
        liveActivity: { type: "pumping", detail: vi.fn(() => undefined) },
        dispatchRestoreTimer: vi.fn(),
      };
      vi.mocked(updateTimerStartTime).mockResolvedValue(true);
      vi.mocked(endTimerLiveActivity).mockResolvedValue(true);
      vi.mocked(startTimerLiveActivity).mockResolvedValue("live-new");

      await editRunningTimerStartTime({
        adapter,
        baby: { id: "baby-1", name: "Baby" },
        userId: "user-1",
        activeTimer: {
          startedAt: "2026-08-06T08:00:00.000Z",
          ...payload,
          lockState: "owned",
          liveActivityId: "live-old",
          timerInstanceId: "timer-1",
          activityId: "record-1",
        },
        payload,
        startedAt: newStart,
        liveActivityIdRef: { current: "live-old" },
        dispatchEditedStart: vi.fn(),
      });

      expect(syncTimerLiveActivityPause).toHaveBeenCalledExactlyOnceWith(
        "live-new",
        "pumping",
        { startTime: newStart, ...expectedTimer }
      );
    }
  );

  it("re-anchors a running Live Activity when its identifier was lost", async () => {
    const newStart = new Date("2026-08-06T07:30:00.000Z");
    const activeTimer: TestActiveTimer = {
      startedAt: "2026-08-06T08:00:00.000Z",
      isPaused: false,
      totalPausedMs: 0,
      lockState: "owned",
      timerInstanceId: "timer-1",
      activityId: "record-1",
    };
    const setActiveTimer = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({ timerInstanceId: "timer-1" })),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(updateTimerStartTime).mockResolvedValue(true);
    vi.mocked(endLiveActivityByType).mockResolvedValue(true);
    vi.mocked(startTimerLiveActivity).mockResolvedValue("live-new");
    const liveActivityIdRef = { current: null as string | null };

    await editRunningTimerStartTime({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      userId: "user-1",
      activeTimer,
      payload: {
        timerInstanceId: "timer-1",
        activityId: "record-1",
        isPaused: false,
        totalPausedMs: 0,
      },
      startedAt: newStart,
      liveActivityIdRef,
      dispatchEditedStart: vi.fn(),
    });

    expect(endTimerLiveActivity).not.toHaveBeenCalled();
    expect(endLiveActivityByType).toHaveBeenCalledWith("sleep");
    expect(startTimerLiveActivity).toHaveBeenCalledWith(
      "sleep",
      "Baby",
      "nap",
      newStart,
      { babyId: "baby-1", timerInstanceId: "timer-1", userId: "user-1" }
    );
    expect(liveActivityIdRef.current).toBe("live-new");
    expect(setActiveTimer).toHaveBeenCalledWith(
      "baby-1",
      expect.objectContaining({ liveActivityId: "live-new" })
    );
  });

  it("queues a transport-failed edit before applying it locally", async () => {
    const newStart = new Date("2026-08-06T07:30:00.000Z");
    const activeTimer: TestActiveTimer = {
      startedAt: "2026-08-06T08:00:00.000Z",
      isPaused: true,
      pausedAt: "2026-08-06T09:00:00.000Z",
      totalPausedMs: 0,
      lockState: "owned",
      timerInstanceId: "timer-1",
      activityId: "record-1",
    };
    const encodedTimerData = {
      timerInstanceId: "timer-1",
      activityId: "record-1",
      isPaused: true,
      pausedAt: "2026-08-06T09:00:00.000Z",
      totalPausedMs: 0,
      effectiveStartTime: "2026-08-06T08:00:00.000Z",
      accumulatedSeconds: 3600,
    };
    const setActiveTimer = vi.fn();
    const dispatchEditedStart = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => encodedTimerData),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({
          isPaused: false,
          totalPausedMs: 0,
        })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(updateTimerStartTime).mockRejectedValue(
      new TypeError("Network request failed")
    );
    vi.mocked(queuePendingTimerStartEdit).mockResolvedValue();
    vi.mocked(startTimerLiveActivity).mockResolvedValue(null);

    await editRunningTimerStartTime({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      userId: "user-1",
      activeTimer,
      payload: {
        timerInstanceId: "timer-1",
        activityId: "record-1",
        isPaused: true,
        pausedAt: "2026-08-06T09:00:00.000Z",
        totalPausedMs: 0,
      },
      startedAt: newStart,
      liveActivityIdRef: { current: null },
      dispatchEditedStart,
    });

    expect(queuePendingTimerStartEdit).toHaveBeenCalledWith(
      "baby-1",
      "sleep",
      "user-1",
      "timer-1",
      newStart,
      {
        ...encodedTimerData,
        effectiveStartTime: newStart.toISOString(),
        accumulatedSeconds: 5400,
      }
    );
    expect(setActiveTimer).toHaveBeenCalledWith(
      "baby-1",
      expect.objectContaining({ startedAt: newStart.toISOString() })
    );
    expect(dispatchEditedStart).toHaveBeenCalledWith(newStart);
    expect(startTimerLiveActivity).not.toHaveBeenCalled();
  });

  it("leaves completed pauses out of a paused tummy time timer's frozen server value", async () => {
    const newStart = new Date("2026-08-06T09:58:00.000Z");
    const pausedTimer = {
      timerInstanceId: "timer-1",
      activityId: "record-1",
      isPaused: true,
      pausedAt: "2026-08-06T10:20:00.000Z",
      totalPausedMs: 180_000,
    };
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "tummyTime",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer: vi.fn(),
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => pausedTimer),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "tummyTime", detail: vi.fn(() => undefined) },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(updateTimerStartTime).mockResolvedValue();
    vi.mocked(startTimerLiveActivity).mockResolvedValue(null);

    await editRunningTimerStartTime({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      userId: "user-1",
      activeTimer: {
        ...pausedTimer,
        startedAt: "2026-08-06T10:00:00.000Z",
        lockState: "owned",
      },
      payload: pausedTimer,
      startedAt: newStart,
      liveActivityIdRef: { current: null },
      dispatchEditedStart: vi.fn(),
    });

    // 22 minutes since the new start, minus the 3-minute resumed pause.
    expect(updateTimerStartTime).toHaveBeenCalledWith(
      "baby-1",
      "tummyTime",
      "user-1",
      newStart,
      expect.objectContaining({ accumulatedSeconds: 19 * 60 })
    );
  });

  it("queues an offline edit before applying it locally", async () => {
    const newStart = new Date("2026-08-06T07:30:00.000Z");
    const activeTimer: TestActiveTimer = {
      startedAt: "2026-08-06T08:00:00.000Z",
      isPaused: false,
      totalPausedMs: 0,
      lockState: "offline",
      timerInstanceId: "timer-1",
      activityId: "record-1",
    };
    const timerData = {
      timerInstanceId: "timer-1",
      activityId: "record-1",
      isPaused: false,
      totalPausedMs: 0,
    };
    const setActiveTimer = vi.fn();
    const dispatchEditedStart = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => timerData),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(queuePendingTimerStartEdit).mockResolvedValue();

    await editRunningTimerStartTime({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      userId: "user-1",
      activeTimer,
      payload: {
        timerInstanceId: "timer-1",
        activityId: "record-1",
        isPaused: false,
        totalPausedMs: 0,
      },
      startedAt: newStart,
      liveActivityIdRef: { current: null },
      dispatchEditedStart,
    });

    expect(updateTimerStartTime).not.toHaveBeenCalled();
    expect(queuePendingTimerStartEdit).toHaveBeenCalledWith(
      "baby-1",
      "sleep",
      "user-1",
      "timer-1",
      newStart,
      {
        ...timerData,
        effectiveStartTime: newStart.toISOString(),
      }
    );
    expect(setActiveTimer).toHaveBeenCalledWith(
      "baby-1",
      expect.objectContaining({ startedAt: newStart.toISOString() })
    );
    expect(dispatchEditedStart).toHaveBeenCalledWith(newStart);
  });

  it("applies an account-less edit locally without writing or queuing", async () => {
    const newStart = new Date("2026-08-06T07:30:00.000Z");
    const activeTimer: TestActiveTimer = {
      startedAt: "2026-08-06T08:00:00.000Z",
      isPaused: false,
      totalPausedMs: 0,
      lockState: "accountless",
      timerInstanceId: "timer-1",
      activityId: "record-1",
    };
    const setActiveTimer = vi.fn();
    const dispatchEditedStart = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({
          timerInstanceId: "timer-1",
          activityId: "record-1",
          isPaused: false,
          totalPausedMs: 0,
        })),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer: vi.fn(),
    };

    await editRunningTimerStartTime({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      activeTimer,
      payload: {
        timerInstanceId: "timer-1",
        activityId: "record-1",
        isPaused: false,
        totalPausedMs: 0,
      },
      startedAt: newStart,
      liveActivityIdRef: { current: null },
      dispatchEditedStart,
    });

    expect(updateTimerStartTime).not.toHaveBeenCalled();
    expect(queuePendingTimerStartEdit).not.toHaveBeenCalled();
    expect(setActiveTimer).toHaveBeenCalledWith(
      "baby-1",
      expect.objectContaining({ startedAt: newStart.toISOString() })
    );
    expect(dispatchEditedStart).toHaveBeenCalledWith(newStart);
  });

  it("queues an account-less timer edit after the caregiver signs in", async () => {
    const newStart = new Date("2026-08-06T07:30:00.000Z");
    const activeTimer: TestActiveTimer = {
      startedAt: "2026-08-06T08:00:00.000Z",
      isPaused: false,
      totalPausedMs: 0,
      lockState: "accountless",
      timerInstanceId: "timer-1",
      activityId: "record-1",
    };
    const timerData = {
      timerInstanceId: "timer-1",
      activityId: "record-1",
      isPaused: false,
      totalPausedMs: 0,
    };
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer: vi.fn(),
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => timerData),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(queuePendingTimerStartEdit).mockResolvedValue();

    await editRunningTimerStartTime({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      userId: "user-1",
      activeTimer,
      payload: timerData,
      startedAt: newStart,
      liveActivityIdRef: { current: null },
      dispatchEditedStart: vi.fn(),
    });

    expect(updateTimerStartTime).not.toHaveBeenCalled();
    expect(queuePendingTimerStartEdit).toHaveBeenCalledWith(
      "baby-1",
      "sleep",
      "user-1",
      "timer-1",
      newStart,
      {
        ...timerData,
        effectiveStartTime: newStart.toISOString(),
      }
    );
  });
});

describe("restoreTimerLifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("restores a timer without an account into the account-less state", async () => {
    const activeTimer: TestActiveTimer = {
      startedAt: "2026-08-05T12:00:00.000Z",
      isPaused: false,
      totalPausedMs: 0,
      lockState: "offline",
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    };
    const setActiveTimer = vi.fn();
    const dispatchRestoreTimer = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn().mockResolvedValue(activeTimer),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({})),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "activity-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer,
    };
    vi.mocked(readPendingTimerStop).mockResolvedValue(null);
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    });
    vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);
    vi.mocked(startTimerLiveActivity).mockResolvedValue(null);

    await restoreTimerLifecycle({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      user: null,
      completedRecords: [],
      stopVersionAtStart: 0,
      currentStopVersion: () => 0,
      isStopping: () => false,
      isCurrentBabyBinding: () => true,
      liveActivityIdRef: { current: null },
      refreshLocks: vi.fn(),
      persistRecord: vi.fn(),
      dispatchStopTimer: vi.fn(),
      dispatchAddRecord: vi.fn(),
      errorLabel: "[TimerLifecycleTest]",
    });

    expect(reconcileTimerLock).not.toHaveBeenCalled();
    expect(setActiveTimer).toHaveBeenCalledWith(
      "baby-1",
      expect.objectContaining({ lockState: "accountless" })
    );
    expect(dispatchRestoreTimer).toHaveBeenCalledWith(
      expect.objectContaining({ lockState: "accountless" })
    );
  });

  it("restores an account-less timer as offline after the caregiver signs in", async () => {
    const activeTimer: TestActiveTimer = {
      startedAt: "2026-08-05T12:00:00.000Z",
      isPaused: false,
      totalPausedMs: 0,
      lockState: "accountless",
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    };
    const setActiveTimer = vi.fn();
    const dispatchRestoreTimer = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn().mockResolvedValue(activeTimer),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({})),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "activity-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer,
    };
    vi.mocked(readPendingTimerStop).mockResolvedValue(null);
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    });
    vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);
    vi.mocked(startTimerLiveActivity).mockResolvedValue(null);

    await restoreTimerLifecycle({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      user: { id: "user-1", householdId: null },
      completedRecords: [],
      stopVersionAtStart: 0,
      currentStopVersion: () => 0,
      isStopping: () => false,
      isCurrentBabyBinding: () => true,
      liveActivityIdRef: { current: null },
      refreshLocks: vi.fn(),
      persistRecord: vi.fn(),
      dispatchStopTimer: vi.fn(),
      dispatchAddRecord: vi.fn(),
      errorLabel: "[TimerLifecycleTest]",
    });

    expect(setActiveTimer).toHaveBeenCalledWith(
      "baby-1",
      expect.objectContaining({ lockState: "offline" })
    );
    expect(dispatchRestoreTimer).toHaveBeenCalledWith(
      expect.objectContaining({ lockState: "offline" })
    );
  });

  it("clears an owned local timer without saving when its server lock vanished", async () => {
    const clearActiveTimer = vi.fn();
    const dispatchStopTimer = vi.fn();
    const persistRecord = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn().mockResolvedValue({
          startedAt: "2026-08-05T12:00:00.000Z",
          isPaused: false,
          totalPausedMs: 0,
          lockState: "owned",
          timerInstanceId: "timer-1",
          activityId: "activity-1",
        }),
        setActiveTimer: vi.fn(),
        clearActiveTimer,
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({})),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "activity-1" })),
      liveActivity: { type: "sleep", detail: vi.fn() },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(readPendingTimerStop).mockResolvedValue(null);
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    });
    vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);

    await restoreTimerLifecycle({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      user: { id: "user-1", householdId: "household-1" },
      completedRecords: [],
      stopVersionAtStart: 0,
      currentStopVersion: () => 0,
      isStopping: () => false,
      isCurrentBabyBinding: () => true,
      liveActivityIdRef: { current: null },
      refreshLocks: vi.fn(),
      persistRecord,
      dispatchStopTimer,
      dispatchAddRecord: vi.fn(),
      errorLabel: "[TimerLifecycleTest]",
      timerSnapshot: Promise.resolve([]),
    });

    expect(clearActiveTimer).toHaveBeenCalledWith("baby-1");
    expect(dispatchStopTimer).toHaveBeenCalledOnce();
    expect(persistRecord).not.toHaveBeenCalled();
    expect(reconcileTimerLock).not.toHaveBeenCalled();
    expect(endLiveActivityByType).toHaveBeenCalledWith("sleep");
  });

  it.each(["offline", "42501"])(
    "restores an owned local timer when the server snapshot fails with %s",
    async (code) => {
      const clearActiveTimer = vi.fn();
      const dispatchRestoreTimer = vi.fn();
      const adapter: TimerLifecycleAdapter<
        TestPayload,
        TestActiveTimer,
        { id: string },
        { id: string }
      > = {
        activityType: "sleep",
        discardsShortSessions: false,
        storage: {
          getActiveTimer: vi.fn().mockResolvedValue({
            startedAt: "2026-08-05T12:00:00.000Z",
            isPaused: false,
            totalPausedMs: 0,
            lockState: "owned",
            timerInstanceId: "timer-1",
            activityId: "activity-1",
          }),
          setActiveTimer: vi.fn(),
          clearActiveTimer,
          getRecordById: vi.fn(),
        },
        timerDataCodec: {
          encode: vi.fn(() => ({})),
          decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
          fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        },
        buildRecord: vi.fn(() => ({ id: "activity-1" })),
        liveActivity: { type: "sleep", detail: vi.fn() },
        dispatchRestoreTimer,
      };
      vi.mocked(readPendingTimerStop).mockResolvedValue(null);
      vi.mocked(resolveTimerIdentity).mockResolvedValue({
        timerInstanceId: "timer-1",
        activityId: "activity-1",
      });
      vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);
      vi.mocked(reconcileTimerLock).mockResolvedValue({ state: "owned" });
      vi.mocked(startTimerLiveActivity).mockResolvedValue(null);

      await expect(
        restoreTimerLifecycle({
          adapter,
          baby: { id: "baby-1", name: "Baby" },
          user: { id: "user-1", householdId: "household-1" },
          completedRecords: [],
          stopVersionAtStart: 0,
          currentStopVersion: () => 0,
          isStopping: () => false,
          isCurrentBabyBinding: () => true,
          liveActivityIdRef: { current: null },
          refreshLocks: vi.fn(),
          persistRecord: vi.fn(),
          dispatchStopTimer: vi.fn(),
          dispatchAddRecord: vi.fn(),
          errorLabel: "[TimerLifecycleTest]",
          timerSnapshot: Promise.reject(
            code === "42501"
              ? {
                  code,
                  message: "permission denied for table active_timers",
                  timerResource: "active_timers",
                }
              : new TypeError("offline")
          ),
        })
      ).resolves.toBeUndefined();

      expect(clearActiveTimer).not.toHaveBeenCalled();
      expect(reconcileTimerLock).not.toHaveBeenCalled();
      expect(dispatchRestoreTimer).toHaveBeenCalledWith(
        expect.objectContaining({ lockState: "owned" })
      );
      expect(adapter.storage.setActiveTimer).not.toHaveBeenCalled();
      expect(startTimerLiveActivity).toHaveBeenCalledWith(
        "sleep",
        "Baby",
        undefined,
        new Date("2026-08-05T12:00:00.000Z"),
        { babyId: "baby-1", timerInstanceId: "timer-1", userId: "user-1" }
      );
    }
  );

  it.each(["signed_out", "revoked", "reconciliation_revoked"] as const)(
    "handles %s access during local timer restore",
    async (reason) => {
      const clearActiveTimer = vi.fn();
      const dispatchRestoreTimer = vi.fn();
      const adapter: TimerLifecycleAdapter<
        TestPayload,
        TestActiveTimer,
        { id: string },
        { id: string }
      > = {
        activityType: "sleep",
        discardsShortSessions: false,
        storage: {
          getActiveTimer: vi.fn().mockResolvedValue({
            startedAt: "2026-08-05T12:00:00.000Z",
            isPaused: false,
            totalPausedMs: 0,
            lockState: "owned",
            timerInstanceId: "timer-1",
            activityId: "activity-1",
          }),
          setActiveTimer: vi.fn(),
          clearActiveTimer,
          getRecordById: vi.fn(),
        },
        timerDataCodec: {
          encode: vi.fn(() => ({})),
          decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
          fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        },
        buildRecord: vi.fn(() => ({ id: "activity-1" })),
        liveActivity: { type: "sleep", detail: vi.fn() },
        dispatchRestoreTimer,
      };
      vi.mocked(readPendingTimerStop).mockResolvedValue(null);
      vi.mocked(resolveTimerIdentity).mockResolvedValue({
        timerInstanceId: "timer-1",
        activityId: "activity-1",
      });
      vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);
      vi.mocked(reconcileTimerLock).mockResolvedValue({ state: "owned" });
      if (reason === "reconciliation_revoked") {
        vi.mocked(reconcileTimerLock).mockRejectedValueOnce(
          new TimerAccessUnavailableError("revoked")
        );
      }
      vi.mocked(startTimerLiveActivity).mockResolvedValue(null);

      await expect(
        restoreTimerLifecycle({
          adapter,
          baby: { id: "baby-1", name: "Baby" },
          user: { id: "user-1", householdId: "household-1" },
          completedRecords: [],
          stopVersionAtStart: 0,
          currentStopVersion: () => 0,
          isStopping: () => false,
          isCurrentBabyBinding: () => true,
          liveActivityIdRef: { current: null },
          refreshLocks: vi.fn(),
          persistRecord: vi.fn(),
          dispatchStopTimer: vi.fn(),
          dispatchAddRecord: vi.fn(),
          errorLabel: "[TimerLifecycleTest]",
          timerSnapshot:
            reason === "reconciliation_revoked"
              ? undefined
              : Promise.reject(new TimerAccessUnavailableError(reason)),
        })
      ).resolves.toBeUndefined();

      if (reason === "reconciliation_revoked")
        expect(reconcileTimerLock).toHaveBeenCalledOnce();
      else expect(reconcileTimerLock).not.toHaveBeenCalled();
      if (reason !== "signed_out") {
        expect(clearActiveTimer).toHaveBeenCalledWith("baby-1");
        expect(dispatchRestoreTimer).not.toHaveBeenCalled();
      } else {
        expect(clearActiveTimer).not.toHaveBeenCalled();
        expect(dispatchRestoreTimer).toHaveBeenCalledWith(
          expect.objectContaining({ lockState: "owned" })
        );
      }
    }
  );

  it.each(["signed_out", "network"] as const)(
    "queues secured completion release after %s snapshot failure",
    async (reason) => {
      const clearActiveTimer = vi.fn();
      const dispatchRestoreTimer = vi.fn();
      const adapter: TimerLifecycleAdapter<
        TestPayload,
        TestActiveTimer,
        { id: string },
        { id: string }
      > = {
        activityType: "sleep",
        discardsShortSessions: false,
        storage: {
          getActiveTimer: vi.fn().mockResolvedValue({
            startedAt: "2026-08-05T12:00:00.000Z",
            isPaused: false,
            totalPausedMs: 0,
            lockState: "owned",
            timerInstanceId: "timer-1",
            activityId: "activity-1",
          }),
          setActiveTimer: vi.fn(),
          clearActiveTimer,
          getRecordById: vi.fn(),
        },
        timerDataCodec: {
          encode: vi.fn(() => ({})),
          decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
          fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        },
        buildRecord: vi.fn(() => ({ id: "activity-1" })),
        liveActivity: { type: "sleep", detail: vi.fn() },
        dispatchRestoreTimer,
      };
      vi.mocked(readPendingTimerStop).mockResolvedValue(null);
      vi.mocked(resolveTimerIdentity).mockResolvedValue({
        timerInstanceId: "timer-1",
        activityId: "activity-1",
      });
      vi.mocked(isTimerCompletionSecured).mockResolvedValue(true);
      vi.mocked(reconcileTimerLock).mockResolvedValue({ state: "owned" });
      vi.mocked(releaseTimerLock).mockRejectedValueOnce(
        new TypeError("Failed to fetch")
      );
      vi.mocked(startTimerLiveActivity).mockResolvedValue(null);

      await expect(
        restoreTimerLifecycle({
          adapter,
          baby: { id: "baby-1", name: "Baby" },
          user: { id: "user-1", householdId: "household-1" },
          completedRecords: [],
          stopVersionAtStart: 0,
          currentStopVersion: () => 0,
          isStopping: () => false,
          isCurrentBabyBinding: () => true,
          liveActivityIdRef: { current: null },
          refreshLocks: vi.fn(),
          persistRecord: vi.fn(),
          dispatchStopTimer: vi.fn(),
          dispatchAddRecord: vi.fn(),
          errorLabel: "[TimerLifecycleTest]",
          timerSnapshot: Promise.reject(
            reason === "network"
              ? new TypeError("Failed to fetch")
              : new TimerAccessUnavailableError("signed_out")
          ),
        })
      ).resolves.toBeUndefined();

      expect(clearActiveTimer).toHaveBeenCalledWith("baby-1");
      expect(queuePendingLockRelease).toHaveBeenCalledWith(
        "baby-1",
        "sleep",
        "user-1",
        "timer-1",
        "2026-08-05T12:00:00.000Z"
      );
    }
  );

  it("ends the live activity when a server-only restore discovers revoked access", async () => {
    const clearActiveTimer = vi.fn();
    const dispatchRestoreTimer = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn().mockResolvedValue(null),
        setActiveTimer: vi.fn(),
        clearActiveTimer,
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({})),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "activity-1" })),
      liveActivity: { type: "sleep", detail: vi.fn() },
      dispatchRestoreTimer,
    };
    vi.mocked(getActiveTimerLock).mockRejectedValueOnce(
      new TimerAccessUnavailableError("revoked")
    );
    await expect(
      restoreTimerLifecycle({
        adapter,
        baby: { id: "baby-1", name: "Baby" },
        user: { id: "user-1", householdId: "household-1" },
        completedRecords: [],
        stopVersionAtStart: 0,
        currentStopVersion: () => 0,
        isStopping: () => false,
        isCurrentBabyBinding: () => true,
        liveActivityIdRef: { current: "native-activity" },
        refreshLocks: vi.fn(),
        persistRecord: vi.fn(),
        dispatchStopTimer: vi.fn(),
        dispatchAddRecord: vi.fn(),
        errorLabel: "[TimerLifecycleTest]",
      })
    ).resolves.toBeUndefined();

    expect(clearActiveTimer).toHaveBeenCalledWith("baby-1");
    expect(endTimerLiveActivity).toHaveBeenCalledWith("native-activity");
  });

  it("restarts a resumed timer's Live Activity from the real start", async () => {
    const startedAt = "2026-08-05T12:00:00.000Z";
    const activeTimer: TestActiveTimer = {
      startedAt,
      isPaused: false,
      totalPausedMs: 10 * 60 * 1000,
      lockState: "owned",
    };
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn().mockResolvedValue(activeTimer),
        setActiveTimer: vi.fn(),
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({})),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({
          isPaused: false,
          totalPausedMs: activeTimer.totalPausedMs,
        })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn(() => "nap") },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(readPendingTimerStop).mockResolvedValue(null);
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    });
    vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);
    vi.mocked(startTimerLiveActivity).mockResolvedValue("live-activity-1");

    await restoreTimerLifecycle({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      user: null,
      completedRecords: [],
      stopVersionAtStart: 0,
      currentStopVersion: () => 0,
      isStopping: () => false,
      isCurrentBabyBinding: () => true,
      liveActivityIdRef: { current: null },
      refreshLocks: vi.fn(),
      persistRecord: vi.fn(),
      dispatchStopTimer: vi.fn(),
      dispatchAddRecord: vi.fn(),
      errorLabel: "[TimerLifecycleTest]",
    });

    expect(startTimerLiveActivity).toHaveBeenCalledWith(
      "sleep",
      "Baby",
      "nap",
      new Date(startedAt),
      undefined
    );
    expect(syncTimerLiveActivityPause).not.toHaveBeenCalled();
  });

  it.each([
    ["feeding", "feeding"],
    ["pumping", "pumping"],
    ["tummy_time", "tummyTime"],
  ] as const)(
    "restarts a resumed %s Live Activity from what a stop would save",
    async (activityType, liveActivityType) => {
      const startedAt = "2026-08-05T12:00:00.000Z";
      const activeTimer: TestActiveTimer = {
        startedAt,
        isPaused: false,
        totalPausedMs: 10 * 60 * 1000,
        lockState: "owned",
      };
      const adapter: TimerLifecycleAdapter<
        TestPayload,
        TestActiveTimer,
        { id: string },
        { id: string }
      > = {
        activityType,
        discardsShortSessions: false,
        storage: {
          getActiveTimer: vi.fn().mockResolvedValue(activeTimer),
          setActiveTimer: vi.fn(),
          clearActiveTimer: vi.fn(),
          getRecordById: vi.fn(),
        },
        timerDataCodec: {
          encode: vi.fn(() => ({})),
          decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
          fromActiveTimer: vi.fn(() => ({
            isPaused: false,
            totalPausedMs: activeTimer.totalPausedMs,
          })),
        },
        buildRecord: vi.fn(() => ({ id: "record-1" })),
        liveActivity: { type: liveActivityType, detail: vi.fn(() => undefined) },
        dispatchRestoreTimer: vi.fn(),
      };
      vi.mocked(readPendingTimerStop).mockResolvedValue(null);
      vi.mocked(resolveTimerIdentity).mockResolvedValue({
        timerInstanceId: "timer-1",
        activityId: "activity-1",
      });
      vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);
      vi.mocked(startTimerLiveActivity).mockResolvedValue("live-activity-1");

      await restoreTimerLifecycle({
        adapter,
        baby: { id: "baby-1", name: "Baby" },
        user: null,
        completedRecords: [],
        stopVersionAtStart: 0,
        currentStopVersion: () => 0,
        isStopping: () => false,
        isCurrentBabyBinding: () => true,
        liveActivityIdRef: { current: null },
        refreshLocks: vi.fn(),
        persistRecord: vi.fn(),
        dispatchStopTimer: vi.fn(),
        dispatchAddRecord: vi.fn(),
        errorLabel: "[TimerLifecycleTest]",
      });

      expect(startTimerLiveActivity).toHaveBeenCalledWith(
        liveActivityType,
        "Baby",
        undefined,
        new Date(startedAt),
        undefined
      );
      expect(syncTimerLiveActivityPause).toHaveBeenCalledExactlyOnceWith(
        "live-activity-1",
        liveActivityType,
        { startTime: new Date(startedAt), isPaused: false, totalPausedMs: 10 * 60 * 1000 }
      );
    }
  );

  it("abandons a restore when stop becomes obsolete during storage reads", async () => {
    let resolvePendingStop: (value: null) => void = () => undefined;
    const pendingStopRead = new Promise<null>((resolve) => {
      resolvePendingStop = resolve;
    });
    vi.mocked(readPendingTimerStop).mockReturnValueOnce(pendingStopRead);

    const setActiveTimer = vi.fn();
    const dispatchRestoreTimer = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn().mockResolvedValue({
          startedAt: "2026-08-05T12:00:00.000Z",
          isPaused: false,
          totalPausedMs: 0,
          lockState: "owned",
        }),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({})),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({
          isPaused: false,
          totalPausedMs: 0,
        })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn() },
      dispatchRestoreTimer,
    };
    let stopVersion = 0;

    const restore = restoreTimerLifecycle({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      user: { id: "user-1", householdId: "household-1" },
      completedRecords: [],
      stopVersionAtStart: 0,
      currentStopVersion: () => stopVersion,
      isStopping: () => false,
      isCurrentBabyBinding: () => true,
      liveActivityIdRef: { current: null },
      refreshLocks: vi.fn(),
      persistRecord: vi.fn(),
      dispatchStopTimer: vi.fn(),
      dispatchAddRecord: vi.fn(),
      errorLabel: "[TimerLifecycleTest]",
    });

    await vi.waitFor(() => {
      expect(readPendingTimerStop).toHaveBeenCalledOnce();
    });
    stopVersion = 1;
    resolvePendingStop(null);
    await restore;

    expect(resolveTimerIdentity).not.toHaveBeenCalled();
    expect(reconcileTimerLock).not.toHaveBeenCalled();
    expect(setActiveTimer).not.toHaveBeenCalled();
    expect(dispatchRestoreTimer).not.toHaveBeenCalled();
  });

  it("does not backfill account-less lock state after the restore becomes obsolete", async () => {
    let resolveCompletionCheck: (value: false) => void = () => undefined;
    const completionCheck = new Promise<false>((resolve) => {
      resolveCompletionCheck = resolve;
    });
    vi.mocked(readPendingTimerStop).mockResolvedValue(null);
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    });
    vi.mocked(isTimerCompletionSecured).mockReturnValueOnce(completionCheck);

    const setActiveTimer = vi.fn();
    const dispatchRestoreTimer = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn().mockResolvedValue({
          startedAt: "2026-08-05T12:00:00.000Z",
          isPaused: false,
          totalPausedMs: 0,
          timerInstanceId: "timer-1",
          activityId: "activity-1",
        }),
        setActiveTimer,
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(() => ({})),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
      },
      buildRecord: vi.fn(() => ({ id: "record-1" })),
      liveActivity: { type: "sleep", detail: vi.fn() },
      dispatchRestoreTimer,
    };
    let stopVersion = 0;

    const restore = restoreTimerLifecycle({
      adapter,
      baby: { id: "baby-1", name: "Baby" },
      user: null,
      completedRecords: [],
      stopVersionAtStart: 0,
      currentStopVersion: () => stopVersion,
      isStopping: () => false,
      isCurrentBabyBinding: () => true,
      liveActivityIdRef: { current: null },
      refreshLocks: vi.fn(),
      persistRecord: vi.fn(),
      dispatchStopTimer: vi.fn(),
      dispatchAddRecord: vi.fn(),
      errorLabel: "[TimerLifecycleTest]",
    });

    await vi.waitFor(() => {
      expect(isTimerCompletionSecured).toHaveBeenCalledOnce();
    });
    stopVersion = 1;
    resolveCompletionCheck(false);
    await restore;

    expect(setActiveTimer).not.toHaveBeenCalled();
    expect(dispatchRestoreTimer).not.toHaveBeenCalled();
  });

  it("re-derives unresolved morning classification on a later restore", async () => {
    let derivedClassification: "unresolved" | "automatic" = "unresolved";
    let storedActiveTimer: ActiveSleepTimerData = {
      startedAt: "2026-08-05T06:30:00.000Z",
      type: "nap",
      isPaused: true,
      totalPausedMs: 0,
    };
    const dispatchRestoreTimer = vi.fn();
    const adapter = createSleepTimerAdapter({
      babyId: "baby-1",
      resolveMorningClassification: (_startedAt, stored) =>
        stored ?? derivedClassification,
      dispatchRestoreTimer,
      dayStartHour: 6,
      dayEndHour: 19,
    });
    adapter.storage.getActiveTimer = vi.fn(async () => storedActiveTimer);
    adapter.storage.setActiveTimer = vi.fn(async (_babyId, activeTimer) => {
      storedActiveTimer = activeTimer;
    });
    adapter.storage.clearActiveTimer = vi.fn();
    adapter.storage.getRecordById = vi.fn();
    vi.mocked(readPendingTimerStop).mockResolvedValue(null);
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "timer-1",
      activityId: "activity-1",
    });
    vi.mocked(isTimerCompletionSecured).mockResolvedValue(false);
    vi.mocked(reconcileTimerLock).mockImplementation(
      async ({ persistState }) => {
        await persistState("reconciling");
        return { state: "owned" };
      }
    );

    const restore = () =>
      restoreTimerLifecycle({
        adapter,
        baby: { id: "baby-1", name: "Baby" },
        user: { id: "user-1", householdId: "household-1" },
        completedRecords: [],
        stopVersionAtStart: 0,
        currentStopVersion: () => 0,
        isStopping: () => false,
        isCurrentBabyBinding: () => true,
        liveActivityIdRef: { current: null },
        refreshLocks: vi.fn(),
        persistRecord: vi.fn(),
        dispatchStopTimer: vi.fn(),
        dispatchAddRecord: vi.fn(),
        errorLabel: "[TimerLifecycleTest]",
      });

    await restore();
    expect(dispatchRestoreTimer).toHaveBeenLastCalledWith(
      expect.objectContaining({ morningClassification: "unresolved" })
    );

    derivedClassification = "automatic";
    await restore();

    expect(dispatchRestoreTimer).toHaveBeenLastCalledWith(
      expect.objectContaining({ morningClassification: "automatic" })
    );
  });
});

describe("stopRemoteTimerLifecycle", () => {
  it("uses accepted completion time to discard a remote feed with less than a minute active", async () => {
    const { createFeedingTimerAdapter } =
      await import("./timer-adapters/feeding-timer-adapter");
    const adapter = createFeedingTimerAdapter({
      babyId: "baby-1",
      dispatchRestoreTimer: vi.fn(),
    });
    adapter.storage.getRecordById = vi.fn().mockResolvedValue(null);
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "remote-short",
      activityId: "record-short",
    });
    vi.mocked(acceptTimerCompletion).mockResolvedValue({
      babyId: "baby-1",
      activityType: "feeding",
      timerInstanceId: "remote-short",
      activityId: "record-short",
      startedAt: "2026-08-05T12:00:00Z",
      stoppedAt: "2026-08-05T12:00:30Z",
      status: "pending",
    });
    vi.mocked(releaseTimerLockDurably).mockResolvedValue(true);
    const persistRecord = vi.fn().mockResolvedValue({ id: "record-short" });
    const result = await stopRemoteTimerLifecycle({
      adapter,
      babyId: "baby-1",
      userId: "stopper",
      lock: {
        id: "lock",
        babyId: "baby-1",
        activityType: "feeding",
        startedBy: "starter",
        startedByName: "Starter",
        startedAt: "2026-08-05T12:00:00Z",
        timerData: { timerInstanceId: "remote-short" },
      },
      requestedStopTime: new Date("2026-08-05T12:05:00Z"),
      persistRecord,
      dispatchAddRecord: vi.fn(),
    });
    expect(result).toBeNull();
    expect(persistRecord).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("saves a stopper-owned record from lock data and durably releases the lock", async () => {
    const buildRecord = vi.fn(() => ({ id: "deterministic-activity" }));
    const persistRecord = vi.fn(async () => ({ id: "deterministic-activity" }));
    const dispatchAddRecord = vi.fn();
    const adapter: TimerLifecycleAdapter<
      TestPayload,
      TestActiveTimer,
      { id: string },
      { id: string }
    > = {
      activityType: "sleep",
      discardsShortSessions: false,
      storage: {
        getActiveTimer: vi.fn(),
        setActiveTimer: vi.fn(),
        clearActiveTimer: vi.fn(),
        getRecordById: vi.fn(),
      },
      timerDataCodec: {
        encode: vi.fn(),
        decode: vi.fn(() => ({ isPaused: false, totalPausedMs: 0 })),
        fromActiveTimer: vi.fn(),
      },
      buildRecord,
      liveActivity: { type: "sleep", detail: vi.fn() },
      dispatchRestoreTimer: vi.fn(),
    };
    vi.mocked(resolveTimerIdentity).mockResolvedValue({
      timerInstanceId: "timer-remote",
      activityId: "deterministic-activity",
    });
    vi.mocked(acceptTimerCompletion).mockResolvedValue({
      babyId: "baby-1",
      activityType: "sleep",
      timerInstanceId: "timer-remote",
      activityId: "deterministic-activity",
      startedAt: "2026-08-05T12:00:00.000Z",
      stoppedAt: "2026-08-05T12:05:00.000Z",
      status: "pending",
    });
    vi.mocked(releaseTimerLockDurably).mockResolvedValue(true);

    await expect(
      stopRemoteTimerLifecycle({
        adapter,
        babyId: "baby-1",
        userId: "stopper-1",
        lock: {
          id: "lock-1",
          babyId: "baby-1",
          activityType: "sleep",
          startedBy: "starter-1",
          startedByName: "Starter",
          startedAt: "2026-08-05T12:00:00.000Z",
          timerData: { timerInstanceId: "timer-remote", type: "nap" },
        },
        requestedStopTime: new Date("2026-08-05T12:05:00.000Z"),
        persistRecord,
        dispatchAddRecord,
      })
    ).resolves.toEqual({ id: "deterministic-activity" });

    expect(buildRecord).toHaveBeenCalledWith(
      new Date("2026-08-05T12:00:00.000Z"),
      new Date("2026-08-05T12:05:00.000Z"),
      expect.objectContaining({
        timerInstanceId: "timer-remote",
        activityId: "deterministic-activity",
      })
    );
    expect(persistRecord).toHaveBeenCalledWith(
      { id: "deterministic-activity" },
      expect.objectContaining({
        timerInstanceId: "timer-remote",
        startedAt: "2026-08-05T12:00:00.000Z",
      })
    );
    expect(dispatchAddRecord).toHaveBeenCalledWith({
      id: "deterministic-activity",
    });
    expect(releaseTimerLockDurably).toHaveBeenCalledWith(
      "baby-1",
      "sleep",
      "stopper-1",
      "timer-remote",
      "2026-08-05T12:00:00.000Z"
    );
  });
});
describe("stopRemoteTimerLifecycle sleep type", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["no morning answer", "automatic", "night"],
    ["a first nap answer", "confirmed_first_nap", "nap"],
  ] as const)(
    "saves another member's stop of a 19:40 bedtime with %s by the whole sleep",
    async (_name, morningClassification, expectedType) => {
      const startedAt = new Date(2026, 7, 5, 19, 40).toISOString();
      const stoppedAt = new Date(2026, 7, 6, 6, 30).toISOString();
      const adapter = createSleepTimerAdapter({
        babyId: "baby-1",
        resolveMorningClassification: (_startedAt, stored) => stored ?? "automatic",
        dispatchRestoreTimer: vi.fn(),
        dayStartHour: 7,
        dayEndHour: 20,
      });
      adapter.storage.getRecordById = vi.fn().mockResolvedValue(null);
      vi.mocked(resolveTimerIdentity).mockResolvedValue({
        timerInstanceId: "timer-remote",
        activityId: "activity-remote",
      });
      vi.mocked(acceptTimerCompletion).mockResolvedValue({
        babyId: "baby-1",
        activityType: "sleep",
        timerInstanceId: "timer-remote",
        activityId: "activity-remote",
        startedAt,
        stoppedAt,
        status: "pending",
      });
      vi.mocked(releaseTimerLockDurably).mockResolvedValue(true);
      const persistRecord = vi.fn(async (input: { id?: string }) => ({ id: input.id }));

      await stopRemoteTimerLifecycle({
        adapter,
        babyId: "baby-1",
        userId: "stopper-1",
        lock: {
          id: "lock-1",
          babyId: "baby-1",
          activityType: "sleep",
          startedBy: "starter-1",
          startedByName: "Starter",
          startedAt,
          timerData: {
            timerInstanceId: "timer-remote",
            type: "nap",
            morningClassification,
            morningClassificationVersion: 1,
          },
        },
        requestedStopTime: new Date(stoppedAt),
        persistRecord: persistRecord as never,
        dispatchAddRecord: vi.fn(),
      });

      expect(persistRecord).toHaveBeenCalledWith(
        expect.objectContaining({ type: expectedType, morningClassification }),
        expect.anything()
      );
    }
  );
});

describe("observed timer payload decoding", () => {
  it("delivers decoded feeding side fields instead of raw lock JSON", async () => {
    const { createFeedingTimerAdapter } =
      await import("./timer-adapters/feeding-timer-adapter");
    const adapter = createFeedingTimerAdapter({
      babyId: "baby-1",
      dispatchRestoreTimer: vi.fn(),
    });
    const startedAt = "2026-08-05T12:00:00Z";
    const onPauseChange = vi.fn();
    await syncObservedOwnedTimerLock({
      activityType: "feeding",
      timerDataCodec: adapter.timerDataCodec,
      babyId: "baby-1",
      userId: "user-1",
      activeTimer: {
        timerInstanceId: "timer-1",
        startTime: new Date(startedAt),
        lockState: "owned",
        isPaused: false,
        totalPausedMs: 0,
      },
      locks: [
        {
          id: "lock-1",
          babyId: "baby-1",
          activityType: "feeding",
          startedAt,
          startedBy: "user-1",
          startedByName: "Owner",
          timerData: {
            timerInstanceId: "timer-1",
            isPaused: true,
            leftAccumulatedSeconds: "invalid",
            rightAccumulatedSeconds: 42,
          },
        },
      ],
      locksLoading: false,
      observedTimerInstanceIdRef: { current: null },
      onPauseChange,
      onVanished: vi.fn(),
    });
    expect(onPauseChange.mock.calls[0][0]).toMatchObject({
      payload: {
        leftAccumulatedSeconds: 0,
        rightAccumulatedSeconds: 42,
        currentSideStartedAt: startedAt,
      },
    });
    expect(onPauseChange.mock.calls[0][0]).not.toHaveProperty("timerData");
  });
});
