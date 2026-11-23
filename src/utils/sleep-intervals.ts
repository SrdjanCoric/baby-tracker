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
