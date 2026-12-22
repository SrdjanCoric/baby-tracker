import type { BreastSide } from "@/constants/activities";
import type { TimerActivityType } from "@/services/active-timer-service";
import { validateManualFeedingDuration } from "@/validators/feeding";
import { validateManualPumpingDuration } from "@/validators/pumping";
import { validateManualSleepDuration } from "@/validators/sleep";
import { validateManualTummyTimeDuration } from "@/validators/tummyTime";
import { calculateTimerDurationSeconds } from "@/utils/timer-duration";

const HOUR_SECONDS = 60 * 60;
const MINUTE_MS = 60 * 1000;

/** A timer longer than this asks before it saves. */
const ASK_AFTER_SECONDS: Record<TimerActivityType, number> = {
  sleep: 16 * HOUR_SECONDS,
  feeding: 4 * HOUR_SECONDS,
  pumping: 4 * HOUR_SECONDS,
  tummy_time: 4 * HOUR_SECONDS,
};

/** The longest entry each manual entry screen accepts. */
const LONGEST_ENTRY_SECONDS: Record<TimerActivityType, number> = {
  sleep: 24 * HOUR_SECONDS,
  feeding: 2 * HOUR_SECONDS,
  pumping: HOUR_SECONDS,
  tummy_time: 2 * HOUR_SECONDS,
};

const VALIDATE_DURATION: Record<
  TimerActivityType,
  (seconds: number) => string | null
> = {
  sleep: validateManualSleepDuration,
  feeding: validateManualFeedingDuration,
  pumping: validateManualPumpingDuration,
  tummy_time: validateManualTummyTimeDuration,
};

export interface LongTimer {
  startTime: Date;
  isPaused: boolean;
  pausedAt?: Date;
  totalPausedMs: number;
  lastResumedAt?: Date;
  side?: BreastSide;
  leftAccumulatedSeconds?: number;
  rightAccumulatedSeconds?: number;
  currentSideStartedAt?: Date;
}

/** A stop ends a paused timer at the pause, and never later than now. */
export function getTimerStopTime(
  timer: LongTimer,
  requestedEnd: Date | undefined,
  now = new Date()
): Date {
  if (timer.isPaused && timer.pausedAt) return timer.pausedAt;
  if (!requestedEnd || requestedEnd.getTime() > now.getTime()) return now;
  return requestedEnd;
}

/** The length the entry would be saved with, which is also what the timer shows. */
export function getTimerSeconds(
  activityType: TimerActivityType,
  timer: LongTimer,
  end: Date
): number {
  return calculateTimerDurationSeconds(
    timer.startTime,
    end,
    timer.totalPausedMs,
    activityType
  );
}

export function mustAskBeforeSaving(
  activityType: TimerActivityType,
  timer: LongTimer,
  end: Date
): boolean {
  return (
    getTimerSeconds(activityType, timer, end) > ASK_AFTER_SECONDS[activityType]
  );
}

export function canSaveLength(
  activityType: TimerActivityType,
  seconds: number
): boolean {
  return seconds <= LONGEST_ENTRY_SECONDS[activityType];
}

/**
 * Only the total of the finished pauses is stored, and when the last one ended.
 * Treat them as one pause ending there: exact for a single pause.
 */
function pausedMsBefore(timer: LongTimer, time: number, stoppedAt: Date): number {
  if (timer.totalPausedMs <= 0) return 0;
  const start = timer.startTime.getTime();
  const pauseEnd = (timer.lastResumedAt ?? stoppedAt).getTime();
  const pauseStart = Math.max(start, pauseEnd - timer.totalPausedMs);
  if (time >= pauseEnd) return timer.totalPausedMs;
  return Math.max(0, time - pauseStart);
}

function endSides(
  timer: LongTimer,
  end: Date,
  stoppedAt: Date
): Pick<
  LongTimer,
  "side" | "leftAccumulatedSeconds" | "rightAccumulatedSeconds"
> {
  const { side } = timer;
  let left = timer.leftAccumulatedSeconds ?? 0;
  let right = timer.rightAccumulatedSeconds ?? 0;
  const sideStart = timer.currentSideStartedAt ?? timer.startTime;
  // The banked seconds run up to here.
  const bankedUntil =
    timer.isPaused && timer.pausedAt ? timer.pausedAt : sideStart;
  const secondsBetween = (from: Date, to: Date) =>
    Math.max(0, Math.floor((to.getTime() - from.getTime()) / 1000));

  if (end.getTime() >= bankedUntil.getTime()) {
    const added = timer.isPaused ? 0 : secondsBetween(bankedUntil, end);
    return {
      side,
      leftAccumulatedSeconds: left + (side === "right" ? 0 : added),
      rightAccumulatedSeconds: right + (side === "left" ? 0 : added),
    };
  }

  const activeAt = (time: Date) =>
    Math.max(
      0,
      secondsBetween(timer.startTime, time) -
        Math.floor(pausedMsBefore(timer, time.getTime(), stoppedAt) / 1000)
    );
  const activeAtEnd = activeAt(end);
  const activeBanked = activeAt(bankedUntil);
  let lastSide = side;

  if (side === "left" || side === "right") {
    // Take the cut time off the newest nursing first: this side since it began,
    // then the side before it.
    let current = side === "left" ? left : right;
    let other = side === "left" ? right : left;
    let cut = activeBanked - activeAtEnd;
    const take = (available: number) => {
      const taken = Math.min(cut, Math.max(0, available));
      cut -= taken;
      return taken;
    };
    current -= take(Math.min(current, secondsBetween(sideStart, bankedUntil)));
    const continuedAfterPause =
      timer.lastResumedAt?.getTime() === sideStart.getTime();
    if (!continuedAfterPause && end.getTime() < sideStart.getTime() && other > 0) {
      lastSide = side === "left" ? "right" : "left";
    }
    if (continuedAfterPause) current -= take(current);
    other -= take(other);
    current -= take(current);
    left = side === "left" ? current : other;
    right = side === "left" ? other : current;
  } else if (activeBanked > 0) {
    const kept = activeAtEnd / activeBanked;
    left = Math.floor(left * kept);
    right = Math.floor(right * kept);
  }

  return {
    side: lastSide,
    leftAccumulatedSeconds: Math.min(left, activeAtEnd),
    rightAccumulatedSeconds: Math.min(right, activeAtEnd),
  };
}

/**
 * The same timer as if it had been paused at `end`, so the ordinary stop saves
 * it with that end. Pauses and side time after `end` are left out.
 */
export function endTimerAt<TTimer extends LongTimer>(
  timer: TTimer,
  end: Date,
  stoppedAt: Date
): TTimer {
  return {
    ...timer,
    ...(timer.leftAccumulatedSeconds === undefined
      ? {}
      : endSides(timer, end, stoppedAt)),
    isPaused: true,
    pausedAt: end,
    totalPausedMs: pausedMsBefore(timer, end.getTime(), stoppedAt),
  };
}

export function getEndTimeBounds(
  activityType: TimerActivityType,
  timer: LongTimer,
  stoppedAt: Date
): { minimumDate: Date; maximumDate: Date } {
  const start = timer.startTime.getTime();
  const pausedMs = activityType === "sleep" ? 0 : timer.totalPausedMs;
  return {
    minimumDate: new Date(start + MINUTE_MS),
    maximumDate: new Date(
      Math.min(
        stoppedAt.getTime(),
        start + LONGEST_ENTRY_SECONDS[activityType] * 1000 + pausedMs
      )
    ),
  };
}

/**
 * The end for a minute picked on the clock. It keeps the seconds of the start, so 10:00 to 12:00
 * is two hours and not a minute less when the timer began at 10:00:30. A picked time outside the
 * limits stays as it is, so the parent is told why it cannot be saved.
 */
export function endAtPickedMinute(
  timer: LongTimer,
  picked: Date,
  { minimumDate, maximumDate }: { minimumDate: Date; maximumDate: Date }
): Date {
  if (picked.getTime() > maximumDate.getTime()) return picked;
  const end = new Date(picked);
  end.setSeconds(timer.startTime.getSeconds(), timer.startTime.getMilliseconds());
  if (end.getTime() < minimumDate.getTime()) return picked;
  return end.getTime() > maximumDate.getTime() ? maximumDate : end;
}

/** Why the entry cannot be saved with this end, as a translation key. */
export function getEndTimeError(
  activityType: TimerActivityType,
  timer: LongTimer,
  end: Date,
  stoppedAt: Date
): string | null {
  if (end.getTime() > stoppedAt.getTime()) return "validation.endTimeNotInFuture";
  if (end.getTime() < timer.startTime.getTime()) {
    return "validation.endTimeBeforeStart";
  }
  return VALIDATE_DURATION[activityType](
    getTimerSeconds(activityType, endTimerAt(timer, end, stoppedAt), end)
  );
}
