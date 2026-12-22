import type { BreastSide } from "@/constants/activities";

/** How a running breastfeeding timer keeps its time per side. */
export interface FeedingSideTimer {
  side?: BreastSide;
  /** Missing on timers started by an older app version; worked out from the rest then. */
  firstSide?: BreastSide;
  leftAccumulatedSeconds: number;
  rightAccumulatedSeconds: number;
  currentSideStartedAt: Date;
  isPaused: boolean;
  pausedAt?: Date;
  totalPausedMs: number;
}

interface SideSeconds {
  left: number;
  right: number;
}

// Whole seconds are banked at every switch and pause, so real sums can miss the total by a little.
const ROUNDING_SECONDS = 5;

function add(seconds: SideSeconds, side: BreastSide | undefined, amount: number): void {
  if (side === "left" || side === "both") seconds.left += amount;
  if (side === "right" || side === "both") seconds.right += amount;
}

/** Seconds banked before the current stretch; a paused timer has that stretch banked too. */
function bankedBeforeCurrentStretch(timer: FeedingSideTimer): SideSeconds {
  const banked = {
    left: timer.leftAccumulatedSeconds,
    right: timer.rightAccumulatedSeconds,
  };
  if (timer.isPaused) add(banked, timer.side, -currentStretchSeconds(timer));
  return { left: Math.max(0, banked.left), right: Math.max(0, banked.right) };
}

function currentStretchSeconds(timer: FeedingSideTimer): number {
  if (!timer.pausedAt) return 0;
  return Math.max(
    0,
    Math.floor((timer.pausedAt.getTime() - timer.currentSideStartedAt.getTime()) / 1000)
  );
}

/** Split banked time into left only, right only and both at once. */
function splitBankedTime(
  timer: FeedingSideTimer,
  startTime: Date
): Record<BreastSide, number> {
  const { left, right } = bankedBeforeCurrentStretch(timer);
  const spanSeconds = Math.floor(
    (timer.currentSideStartedAt.getTime() - startTime.getTime() - timer.totalPausedMs) / 1000
  );
  const smaller = Math.min(left, right);
  let both = Math.min(smaller, Math.max(0, left + right - spanSeconds));
  if (both > 0 && smaller - both <= ROUNDING_SECONDS) both = smaller;
  return { left: left - both, right: right - both, both };
}

/** The side the feed began on, as recorded or worked out from the time per side. */
export function resolveFirstSide(
  timer: FeedingSideTimer,
  startTime: Date
): BreastSide | undefined {
  const { side, firstSide } = timer;
  const banked = splitBankedTime(timer, startTime);
  // A recorded first side with no time left was never really used, or was cut off since.
  if (firstSide && banked[firstSide] > 0) return firstSide;
  const used = (["left", "right", "both"] as const).filter((each) => banked[each] > 0);
  if (used.length === 0) return side;
  // Without a pause, earlier time on the current side means the parent came back to it.
  // With one, the current stretch may only be the resumed second side.
  if (side && used.includes(side) && timer.totalPausedMs === 0) return side;
  return used.find((each) => each !== side) ?? side;
}

/**
 * Side times after the start moves. Time added or removed at the start belongs to the first
 * side; once that side runs out, the rest comes from the stretches that followed it.
 */
export function moveFeedingTimerStart(
  timer: FeedingSideTimer,
  startTime: Date,
  newStart: Date
): Pick<
  FeedingSideTimer,
  "leftAccumulatedSeconds" | "rightAccumulatedSeconds" | "currentSideStartedAt" | "firstSide"
> {
  const { side } = timer;
  let firstSide = resolveFirstSide(timer, startTime);
  let banked = bankedBeforeCurrentStretch(timer);
  let currentSideStartedAt = timer.currentSideStartedAt;
  const addedMs = startTime.getTime() - newStart.getTime();

  if (newStart.getTime() >= currentSideStartedAt.getTime()) {
    // Everything before the current stretch is cut off.
    banked = { left: 0, right: 0 };
    currentSideStartedAt = newStart;
    firstSide = side;
  } else if (addedMs >= 0) {
    if (
      firstSide === side &&
      banked.left === 0 &&
      banked.right === 0 &&
      currentSideStartedAt.getTime() === startTime.getTime()
    ) {
      currentSideStartedAt = newStart;
    } else {
      add(banked, firstSide, Math.floor(addedMs / 1000));
    }
  } else {
    const stretches = splitBankedTime(timer, startTime);
    const rank = (stretch: BreastSide) =>
      stretch === firstSide ? 0 : stretch === side ? 2 : 1;
    const order = (["left", "right", "both"] as const).slice().sort(
      (a, b) => rank(a) - rank(b)
    );
    let remaining = Math.ceil(-addedMs / 1000);
    for (const stretch of order) {
      const removed = Math.min(remaining, stretches[stretch]);
      stretches[stretch] -= removed;
      remaining -= removed;
    }
    // Once the first side is cut off, the next one left is the side the feed began on.
    firstSide = order.find((stretch) => stretches[stretch] > 0) ?? side;
    banked = {
      left: stretches.left + stretches.both,
      right: stretches.right + stretches.both,
    };
  }

  if (timer.isPaused) {
    add(banked, side, currentStretchSeconds({ ...timer, currentSideStartedAt }));
  }
  return {
    leftAccumulatedSeconds: banked.left,
    rightAccumulatedSeconds: banked.right,
    currentSideStartedAt,
    firstSide,
  };
}

/** Make the side times of a finished feed add up to its total. */
export function settleSideSeconds(
  timer: FeedingSideTimer,
  startTime: Date,
  seconds: SideSeconds,
  totalSeconds: number
): SideSeconds {
  const left = Math.min(seconds.left, totalSeconds);
  const right = Math.min(seconds.right, totalSeconds);
  if (left === 0 && right === 0) {
    const settled = { left: 0, right: 0 };
    add(settled, timer.side, totalSeconds);
    return settled;
  }
  if (right === 0) return { left: totalSeconds, right: 0 };
  if (left === 0) return { left: 0, right: totalSeconds };

  const missing = totalSeconds - left - right;
  if (missing > 0) {
    const firstSide = resolveFirstSide(timer, startTime);
    return firstSide === "right"
      ? { left, right: right + missing }
      : { left: left + missing, right };
  }
  // Both sides at once stores the full time on each side.
  if (timer.side === "both" && left === right) {
    return { left: totalSeconds, right: totalSeconds };
  }
  if (missing < 0 && missing >= -ROUNDING_SECONDS) {
    return left >= right ? { left: left + missing, right } : { left, right: right + missing };
  }
  return { left, right };
}
