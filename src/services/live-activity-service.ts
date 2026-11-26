import { Platform, NativeModules } from "react-native";
import { recordBreadcrumb, reportIssue } from "@/utils/observability-sink";
import { calculateRunningTimerSeconds } from "@/utils/timer-duration";

export type TimerActivityType = "feeding" | "sleep" | "pumping" | "tummyTime";
export type BreastSide = "left" | "right" | "both";
export type SleepType = "nap" | "night";
export interface LiveActivityTimerIdentity {
  babyId: string;
  timerInstanceId: string;
  userId: string;
}

/**
 * ActivityKit's refusal to start an activity while the app is not in the
 * foreground. The localized prefix varies by device language; this phrase does not.
 */
function isBackgroundStartRefusal(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("Target is not foreground");
}

const LIVE_ACTIVITY_CHECK_TIMEOUT_MS = 3000;
const LIVE_ACTIVITY_START_TIMEOUT_MS = 5000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallbackValue: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(fallbackValue), timeoutMs);
    }),
  ]);
}

interface LiveActivityControllerModule {
  startTimerActivityWithIdentity?(
    activityType: string, babyName: string, context: string | null,
    startTimeISO: string | null, identity: LiveActivityTimerIdentity
  ): Promise<string | null>;
  bindTimerActivity?(activityId: string, identity: LiveActivityTimerIdentity): Promise<void>;
  startTimerActivity(
    activityType: string,
    babyName: string,
    context: string | null,
    startTimeISO: string | null
  ): Promise<string | null>;
  updateTimerActivity(
    activityId: string,
    context: string | null
  ): Promise<boolean>;
  endTimerActivity(activityId: string): Promise<boolean>;
  endAllActivities(): Promise<void>;
  endActivityByType(activityType: string): Promise<boolean>;
  isActivityRunning(activityId: string): Promise<boolean>;
  pauseTimerActivity(activityId: string, activeElapsedSeconds: number): Promise<boolean>;
  resumeTimerActivity(activityId: string, activeElapsedSeconds: number): Promise<boolean>;
  registerPushToStart(): Promise<boolean | null>;
}

function getLiveActivityModule(): LiveActivityControllerModule | null {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return null;
  }

  const module = NativeModules.LiveActivityController as
    | LiveActivityControllerModule
    | undefined;

  if (!module) {
    return null;
  }

  return module;
}

export async function startTimerLiveActivity(
  activityType: TimerActivityType,
  babyName: string,
  context?: BreastSide | SleepType,
  startTime?: Date,
  identity?: LiveActivityTimerIdentity
): Promise<string | null> {
  const module = getLiveActivityModule();
  if (!module) {
    return null;
  }

  try {
    if (Platform.OS === "ios" && identity && module.startTimerActivityWithIdentity) {
      return await module.startTimerActivityWithIdentity(
        activityType, babyName, context ?? null, startTime?.toISOString() ?? null, identity
      );
    }
    const activityId = await module.startTimerActivity(
      activityType,
      babyName,
      context ?? null,
      startTime?.toISOString() ?? null
    );
    return activityId;
  } catch (error) {
    if (isBackgroundStartRefusal(error)) {
      // iOS only starts a Live Activity while the app is on screen; a timer restored
      // in the background simply has none until the next start.
      recordBreadcrumb({ category: "live_activity", message: "start skipped in background", level: "info" });
      return null;
    }
    console.error("[LiveActivity] Failed to start:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "start" } });
    return null;
  }
}

export async function bindTimerLiveActivity(activityId: string, identity: LiveActivityTimerIdentity): Promise<void> {
  if (Platform.OS !== "ios") return;
  try {
    await getLiveActivityModule()?.bindTimerActivity?.(activityId, identity);
  } catch (error) {
    console.error("[LiveActivity] Failed to bind timer identity", error);
    reportIssue({
      name: "live_activity.operation_failed",
      area: "live_activity",
      level: "warning",
      error,
      tags: { op: "bind" },
    });
  }
}

export async function updateTimerLiveActivity(
  activityId: string,
  context?: BreastSide | SleepType
): Promise<boolean> {
  const module = getLiveActivityModule();
  if (!module) {
    return false;
  }

  try {
    const success = await module.updateTimerActivity(activityId, context ?? null);
    return success;
  } catch (error) {
    console.error("[LiveActivity] Failed to update:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "update" } });
    return false;
  }
}

export async function endTimerLiveActivity(activityId: string): Promise<boolean> {
  const module = getLiveActivityModule();
  if (!module) {
    return false;
  }

  try {
    const success = await module.endTimerActivity(activityId);
    return success;
  } catch (error) {
    console.error("[LiveActivity] Failed to end:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "end" } });
    return false;
  }
}

export async function endAllLiveActivities(): Promise<void> {
  const module = getLiveActivityModule();
  if (!module) {
    return;
  }

  try {
    await module.endAllActivities();
  } catch (error) {
    console.error("[LiveActivity] Failed to end all:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "end_all" } });
  }
}

export async function endLiveActivityByType(activityType: TimerActivityType): Promise<boolean> {
  const module = getLiveActivityModule();
  if (!module) {
    return false;
  }

  try {
    const ended = await module.endActivityByType(activityType);
    return ended;
  } catch (error) {
    console.error("[LiveActivity] Failed to end by type:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "end_by_type" } });
    return false;
  }
}

export async function pauseTimerLiveActivity(
  activityId: string,
  activeElapsedSeconds: number
): Promise<boolean> {
  const module = getLiveActivityModule();
  if (!module) {
    return false;
  }

  try {
    const success = await module.pauseTimerActivity(activityId, activeElapsedSeconds);
    return success;
  } catch (error) {
    console.error("[LiveActivity] Failed to pause:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "pause" } });
    return false;
  }
}

export async function resumeTimerLiveActivity(
  activityId: string,
  activeElapsedSeconds: number
): Promise<boolean> {
  const module = getLiveActivityModule();
  if (!module) {
    return false;
  }

  try {
    const success = await module.resumeTimerActivity(activityId, activeElapsedSeconds);
    return success;
  } catch (error) {
    console.error("[LiveActivity] Failed to resume:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "resume" } });
    return false;
  }
}

export async function syncTimerLiveActivityPause(
  activityId: string,
  activityType: TimerActivityType,
  timer: {
    startTime: Date;
    isPaused: boolean;
    pausedAt?: Date;
    totalPausedMs: number;
  },
  now = new Date()
): Promise<boolean> {
  const activeElapsedSeconds = calculateRunningTimerSeconds(timer, activityType, now);
  return timer.isPaused
    ? pauseTimerLiveActivity(activityId, activeElapsedSeconds)
    : resumeTimerLiveActivity(activityId, activeElapsedSeconds);
}

export function isLiveActivitySupported(): boolean {
  if (Platform.OS === "ios") {
    return parseInt(Platform.Version as string, 10) >= 16;
  }
  if (Platform.OS === "android") {
    return typeof Platform.Version === "number" && Platform.Version >= 26;
  }
  return false;
}

export async function isLiveActivityRunning(activityId: string): Promise<boolean> {
  const module = getLiveActivityModule();
  if (!module) {
    return false;
  }

  try {
    const isRunning = await module.isActivityRunning(activityId);
    return isRunning;
  } catch (error) {
    console.error("[LiveActivity] Failed to check activity status:", error);
    reportIssue({ name: "live_activity.operation_failed", area: "live_activity", level: "warning", error, tags: { op: "status" } });
    return false;
  }
}

export async function isLiveActivityRunningWithTimeout(activityId: string): Promise<boolean> {
  return withTimeout(
    isLiveActivityRunning(activityId),
    LIVE_ACTIVITY_CHECK_TIMEOUT_MS,
    false
  );
}

export async function startTimerLiveActivityWithTimeout(
  activityType: TimerActivityType,
  babyName: string,
  context?: BreastSide | SleepType,
  startTime?: Date
): Promise<string | null> {
  return withTimeout(
    startTimerLiveActivity(activityType, babyName, context, startTime),
    LIVE_ACTIVITY_START_TIMEOUT_MS,
    null
  );
}

export async function registerPushToStart(): Promise<boolean> {
  const module = getLiveActivityModule();
  if (!module) return false;

  try {
    const result = await module.registerPushToStart();
    console.log("[LiveActivity] registerPushToStart result:", result);
    return result === true;
  } catch (error) {
    console.error("[LiveActivity] Failed to register push-to-start:", error);
    reportIssue({ name: "live_activity.push_to_start_register_failed", area: "live_activity", level: "warning", error });
    return false;
  }
}
