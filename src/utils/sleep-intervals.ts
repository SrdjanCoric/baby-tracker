import type { StoredSleepEntry } from "@/services/sleep-storage";

export function unionCompletedSleepIntervals(
  sleeps: StoredSleepEntry[]
): StoredSleepEntry[] {
  const completed = sleeps
    .filter((sleep) => sleep.endedAt)
    .map((sleep) => ({ ...sleep }))
    .sort(
      (a, b) =>
        new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
    );
  const unioned: StoredSleepEntry[] = [];

  for (const sleep of completed) {
    const previous = unioned[unioned.length - 1];
    if (!previous) {
      unioned.push(sleep);
      continue;
    }

    const previousEnd = new Date(previous.endedAt!).getTime();
    const sleepStart = new Date(sleep.startedAt).getTime();
    if (sleepStart >= previousEnd) {
      unioned.push(sleep);
      continue;
    }

    const sleepEnd = new Date(sleep.endedAt!).getTime();
    const unionEnd = Math.max(previousEnd, sleepEnd);
    previous.endedAt = new Date(unionEnd).toISOString();
    previous.durationSeconds = Math.floor(
      (unionEnd - new Date(previous.startedAt).getTime()) / 1000
    );
  }

  return [...unioned, ...sleeps.filter((sleep) => !sleep.endedAt)].sort(
    (a, b) =>
      new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
  );
}

const MIN_COUNTED_NAP_MS = 15 * 60 * 1000;

export interface JoinedNap<T> {
  sleeps: T[];
  startedAt: Date;
  endedAt: Date;
  /** False when the nap, first start to last end, is under 15 minutes. */
  isCounted: boolean;
}

/**
 * Joins naps whose awake gap is at most the nap continuation time into one nap.
 * Expects completed naps only; night sleeps never take part.
 */
export function joinContinuedNaps<T extends { startedAt: string; endedAt?: string }>(
  naps: readonly T[],
  napContinuationMinutes: number
): JoinedNap<T>[] {
  const maxGapMs = napContinuationMinutes * 60 * 1000;
  const sorted = naps
    .filter((nap) => nap.endedAt)
    .sort(
      (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
    );
  const joined: JoinedNap<T>[] = [];

  for (const nap of sorted) {
    const startedAt = new Date(nap.startedAt);
    const endedAt = new Date(nap.endedAt!);
    const previous = joined[joined.length - 1];
    if (previous && startedAt.getTime() - previous.endedAt.getTime() <= maxGapMs) {
      previous.sleeps.push(nap);
      if (endedAt > previous.endedAt) previous.endedAt = endedAt;
    } else {
      joined.push({ sleeps: [nap], startedAt, endedAt, isCounted: false });
    }
  }
  for (const nap of joined) {
    nap.isCounted =
      nap.endedAt.getTime() - nap.startedAt.getTime() >= MIN_COUNTED_NAP_MS;
  }
  return joined;
}

/**
 * Drops finished sleeps that lie entirely inside another finished sleep, such as a night
 * waking saved as its own sleep within the night. Such an entry starts after the night does
 * but ends long before the baby woke, so it must never count as the latest sleep or the
 * last wake-up. Exact duplicates and partial overlaps are kept. A running sleep is never
 * dropped and never hides another one.
 */
export function withoutSleepsInsideOthers<
  T extends { startedAt: string; endedAt?: string | null }
>(sleeps: readonly T[]): T[] {
  const finished = sleeps
    .flatMap((sleep, index) => {
      if (!sleep.endedAt) return [];
      const start = new Date(sleep.startedAt).getTime();
      const end = new Date(sleep.endedAt).getTime();
      return Number.isNaN(start) || Number.isNaN(end) ? [] : [{ index, start, end }];
    })
    // The longest of those starting together comes first, so only earlier ones can hold a later one.
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const inside = new Set<number>();
  let latest: { start: number; end: number } | null = null;
  for (const sleep of finished) {
    if (latest && latest.end >= sleep.end && (latest.start < sleep.start || latest.end > sleep.end)) {
      inside.add(sleep.index);
    }
    if (!latest || sleep.end > latest.end) latest = sleep;
  }
  return sleeps.filter((_, index) => !inside.has(index));
}

/** A sleep shorter than this does not restart the awake time; predictions ignore it too. */
export const MIN_AWAKE_RESET_SLEEP_MS = 5 * 60 * 1000;
/** Near bedtime the limit is longer, again as in the predictions. */
export const MIN_AWAKE_RESET_BEDTIME_SLEEP_MS = 15 * 60 * 1000;

/**
 * The sleep the current awake time is counted from: the latest-started sleep,
 * skipping finished sleeps that lie inside another finished one, and those shorter
 * than five minutes, or fifteen when they start in the bedtime zone.
 * bedtimeZoneStartHour is the hour of day the bedtime zone opens.
 */
export function findLastSleepForAwakeTime<
  T extends { startedAt: string; endedAt?: string | null }
>(sleeps: readonly T[], bedtimeZoneStartHour?: number): T | null {
  const sorted = withoutSleepsInsideOthers(sleeps).sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  );
  for (const sleep of sorted) {
    if (sleep.endedAt) {
      const start = new Date(sleep.startedAt);
      const durationMs = new Date(sleep.endedAt).getTime() - start.getTime();
      if (durationMs < MIN_AWAKE_RESET_SLEEP_MS) continue;
      const startHour = start.getHours() + start.getMinutes() / 60;
      if (
        bedtimeZoneStartHour !== undefined &&
        startHour >= bedtimeZoneStartHour &&
        durationMs < MIN_AWAKE_RESET_BEDTIME_SLEEP_MS
      ) {
        continue;
      }
    }
    return sleep;
  }
  return null;
}
