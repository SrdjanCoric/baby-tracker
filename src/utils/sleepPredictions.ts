import { StoredSleepEntry } from "../services/sleep-storage";
import {
  MORNING_CLASSIFICATION_VERSION,
  type MorningClassificationState,
} from "../types/sleep";
import { unionCompletedSleepIntervals } from "./sleep-intervals";
import { zonedWallTime } from "./zoned-time";
import {
  WAKE_WINDOW_PROGRESSIONS,
  getSleepAgeGroupForBaby,
  getStarterWakeWindows,
} from "./sleepGoals";

export const SLEEP_MERGE_THRESHOLD_MINUTES = 25;

export interface SleepPredictionModel {
  primaryNapCount: number;
  secondaryNapCount: number | null;
  startRelativeWakeWindows: Record<string, number>;
  penultimateWakeWindow: number;
  bedtimeWakeWindow: number;
  medianNapDuration: number;
  napCountDistribution: Record<number, number>;
  medianBedtimeStart: number | null;
  /** Nap count shared by each of the last 7 logged days before today, or null. */
  stableNapCount?: number | null;
}

export interface ProcessedSleep {
  startedAt: Date;
  endedAt: Date;
  durationMinutes: number;
  morningClassification?: MorningClassificationState | null;
  morningClassificationVersion?: number | null;
}

export interface ProcessedDay {
  date: string;
  morningWakeTime: Date;
  naps: ProcessedSleep[];
  bedtime: Date | null;
}

export type PredictionType = "nap" | "bedtime";

export interface SleepPrediction {
  predictedTime: Date;
  type: PredictionType;
}

export interface DriftDetectionResult {
  type: "bedtime" | "morning";
  /** A whole hour from 0 to 23, the only kind the settings can save. */
  suggestedHour: number;
  /** The usual time behind the suggestion, as a fractional hour. Kept with a dismissal. */
  exactHour: number;
  currentHour: number;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function getMorningThreshold(dayStartHour: number): number {
  return dayStartHour - 3 - 3 / 60;
}

/** Minutes before day start in which a sleep can still belong to the night. */
const MORNING_WINDOW_MINUTES = 183;

/**
 * True when a sleep starts in the morning window: the last 183 minutes before
 * day start. A sleep that starts there and needs no morning question is the
 * night carrying on.
 */
export function startsInMorningWindow(startedAt: Date, dayStartHour: number): boolean {
  const hours = Math.floor(dayStartHour);
  const minutes = Math.round((dayStartHour - hours) * 60);
  for (const dayOffset of [0, 1]) {
    const dayStart = new Date(startedAt);
    dayStart.setDate(dayStart.getDate() + dayOffset);
    dayStart.setHours(hours, minutes, 0, 0);
    const windowStart = dayStart.getTime() - MORNING_WINDOW_MINUTES * 60 * 1000;
    if (startedAt.getTime() >= windowStart && startedAt.getTime() < dayStart.getTime()) {
      return true;
    }
  }
  return false;
}

export interface MorningSleepSession {
  startedAt: Date | string;
  endedAt?: Date | string | null;
  morningClassification?: MorningClassificationState | null;
  morningClassificationVersion?: number | null;
  deleted?: boolean;
}

export interface MorningSleepResolution<T extends MorningSleepSession> {
  anchor: Date;
  dayStart: Date;
  overnightSleep: T | null;
  continuation: T | null;
  continuations: T[];
  pendingConfirmations: T[];
  morningWakeTime: Date | null;
  isContinuationActive: boolean;
  hasUnresolvedMorning: boolean;
}

export function resolveMorningSleep<T extends MorningSleepSession>(
  sleeps: readonly T[],
  dayStartHour: number,
  referenceDate: Date = new Date(),
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES,
  timeZone?: string
): MorningSleepResolution<T> {
  const dayStart = hourToDate(dayStartHour, referenceDate, timeZone);
  const anchor = new Date(dayStart.getTime() - 183 * 60 * 1000);
  const nowMs = referenceDate.getTime();
  const validSleeps = sleeps.filter((sleep) => !sleep.deleted);

  const overnightSleep = [...validSleeps]
    .filter((sleep) => {
      if (!sleep.endedAt) return false;
      const startedAt = new Date(sleep.startedAt).getTime();
      const endedAt = new Date(sleep.endedAt).getTime();
      return startedAt < anchor.getTime()
        && endedAt >= anchor.getTime()
        && endedAt <= nowMs;
    })
    .sort((a, b) => new Date(b.endedAt!).getTime() - new Date(a.endedAt!).getTime())[0] ?? null;

  const overnightEnd = overnightSleep?.endedAt
    ? new Date(overnightSleep.endedAt)
    : null;
  const earlySleeps = [...validSleeps]
    .filter((sleep) => {
      const startedAt = new Date(sleep.startedAt).getTime();
      const endedAt = sleep.endedAt ? new Date(sleep.endedAt).getTime() : null;
      const earliestStart = overnightEnd?.getTime() ?? anchor.getTime();
      return sleep !== overnightSleep
        && startedAt >= earliestStart
        && startedAt < dayStart.getTime()
        && startedAt <= nowMs
        && (endedAt === null || endedAt <= nowMs);
    })
    .sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime());

  const continuations: T[] = [];
  const pendingConfirmations: T[] = [];
  let morningWakeTime = overnightEnd;
  let lastRelevantEnd = overnightEnd;
  let firstNapSettled = false;

  for (const sleep of earlySleeps) {
    const startedAt = new Date(sleep.startedAt);
    const endedAt = sleep.endedAt ? new Date(sleep.endedAt) : null;
    const isLegacy = sleep.morningClassificationVersion == null;
    const state = sleep.morningClassification ?? null;

    if (state === "confirmed_first_nap") {
      firstNapSettled = true;
      continue;
    }
    if (firstNapSettled) continue;
    if (isLegacy && continuations.length > 0) continue;

    const gapMinutes = lastRelevantEnd
      ? minutesBetween(lastRelevantEnd, startedAt)
      : 0;
    const isAutomaticContinuation = !overnightSleep
      ? continuations.length === 0
      : gapMinutes <= continuationAllowanceMinutes;
    const isNightContinuation = state === "confirmed_night_continuation"
      || !overnightSleep && continuations.length === 0
      || state === "automatic" && isAutomaticContinuation
      || state === null && (isLegacy || isAutomaticContinuation);

    if (isNightContinuation) {
      continuations.push(sleep);
      if (endedAt) {
        morningWakeTime = endedAt;
        lastRelevantEnd = endedAt;
      }
      continue;
    }

    pendingConfirmations.push(sleep);
    if (endedAt) lastRelevantEnd = endedAt;
  }

  return {
    anchor,
    dayStart,
    overnightSleep,
    continuation: continuations[0] ?? null,
    continuations,
    pendingConfirmations,
    morningWakeTime,
    isContinuationActive: continuations.some((sleep) => !sleep.endedAt),
    hasUnresolvedMorning: pendingConfirmations.length > 0,
  };
}

export function findPendingMorningConfirmations<T extends MorningSleepSession>(
  sleeps: readonly T[],
  dayStartHour: number,
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES,
  referenceDate: Date = new Date()
): T[] {
  const pending = new Set<T>();
  const dateKeys = new Set<string>();

  for (const sleep of sleeps) {
    if (sleep.deleted || sleep.morningClassificationVersion == null) continue;
    const startedAt = new Date(sleep.startedAt);
    if (startedAt.getTime() > referenceDate.getTime()) continue;
    dateKeys.add(getDayKey(startedAt));
  }

  for (const dateKey of dateKeys) {
    const endOfDay = new Date(`${dateKey}T23:59:59.999`);
    const resolution = resolveMorningSleep(
      sleeps,
      dayStartHour,
      endOfDay.getTime() > referenceDate.getTime() ? referenceDate : endOfDay,
      continuationAllowanceMinutes
    );
    for (const sleep of resolution.pendingConfirmations) pending.add(sleep);
  }

  return [...pending].sort(
    (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
  );
}

export interface LogPastSleepDecision {
  action: "save" | "ask";
  /** Absent means the clock rule decides, as for any other sleep. */
  sleepType?: "nap" | "night";
  /** Absent means the save works out the morning state itself. */
  morningClassification?: MorningClassificationState;
}

/** The morning window on the calendar date of `startedAt`, end exclusive. */
export function getMorningWindow(
  startedAt: Date,
  dayStartHour: number
): { start: Date; end: Date } {
  const end = hourToDate(dayStartHour, startedAt);
  return { start: new Date(end.getTime() - 183 * 60 * 1000), end };
}

export function decideLogPastSleep<T extends MorningSleepSession>(
  sleeps: readonly T[],
  candidate: { startedAt: Date; endedAt: Date },
  dayStartHour: number
): LogPastSleepDecision {
  const window = getMorningWindow(candidate.startedAt, dayStartHour);
  const startMs = candidate.startedAt.getTime();
  if (startMs < window.start.getTime() || startMs >= window.end.getTime()) {
    return { action: "save" };
  }

  const firstNapIsSet = sleeps.some((sleep) => {
    const otherStartMs = new Date(sleep.startedAt).getTime();
    return !sleep.deleted
      && sleep.morningClassification === "confirmed_first_nap"
      && otherStartMs >= window.start.getTime()
      && otherStartMs < startMs;
  });
  if (firstNapIsSet) {
    return {
      action: "save",
      sleepType: "nap",
      morningClassification: "confirmed_first_nap",
    };
  }
  if (candidate.endedAt.getTime() > window.end.getTime()) return { action: "ask" };
  return {
    action: "save",
    sleepType: "night",
    morningClassification: "confirmed_night_continuation",
  };
}

export function classifyNewMorningSleep<T extends MorningSleepSession>(
  sleeps: readonly T[],
  candidate: MorningSleepSession,
  dayStartHour: number,
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES,
  referenceDate: Date = new Date(),
  timeZone?: string
): MorningClassificationState {
  const versionedCandidate: MorningSleepSession = {
    ...candidate,
    morningClassification: "automatic",
    morningClassificationVersion: MORNING_CLASSIFICATION_VERSION,
  };
  const resolution = resolveMorningSleep(
    [...sleeps, versionedCandidate],
    dayStartHour,
    referenceDate,
    continuationAllowanceMinutes,
    timeZone
  );

  return resolution.pendingConfirmations.includes(versionedCandidate)
    ? "unresolved"
    : "automatic";
}

/**
 * True when a finished sleep that needed no morning question is the night carrying on.
 * It asks resolveMorningSleep, so the saved type agrees with what the predictions do.
 */
export function isAutomaticNightContinuation<T extends MorningSleepSession>(
  sleeps: readonly T[],
  candidate: { startedAt: Date; endedAt: Date },
  dayStartHour: number,
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES
): boolean {
  if (!startsInMorningWindow(candidate.startedAt, dayStartHour)) return false;
  const versionedCandidate: MorningSleepSession = {
    ...candidate,
    morningClassification: "automatic",
    morningClassificationVersion: MORNING_CLASSIFICATION_VERSION,
  };
  return resolveMorningSleep(
    [...sleeps, versionedCandidate],
    dayStartHour,
    candidate.endedAt,
    continuationAllowanceMinutes
  ).continuations.includes(versionedCandidate);
}

/** Imported history settles undecided mornings: wakings before 05:00 are night feeds. */
export const IMPORTED_NIGHT_WAKING_END_HOUR = 5;
/** Imported history settles undecided mornings: wakings from 08:00 start the day. */
export const IMPORTED_DAY_WAKING_HOUR = 8;
/** Shortest awake time treated as starting the day; night feeds often take an hour. */
export const IMPORTED_NIGHT_WAKING_MINUTES = 90;

/**
 * Settles an imported sleep's morning state so history never asks the parent to confirm.
 * Returns null for sleeps outside the morning window; callers store those without a
 * classification version, which later zone or day-start changes treat as legacy, never pending.
 */
export function classifyImportedMorningSleep<T extends MorningSleepSession>(
  sleeps: readonly T[],
  candidate: MorningSleepSession,
  options: {
    dayStartHour: number;
    continuationAllowanceMinutes: number;
    firstWakeWindowMinutes?: number;
    referenceDate?: Date;
    timeZone?: string;
  }
): "confirmed_first_nap" | "confirmed_night_continuation" | null {
  const versionedCandidate: MorningSleepSession = {
    ...candidate,
    morningClassification: "automatic",
    morningClassificationVersion: MORNING_CLASSIFICATION_VERSION,
  };
  const resolution = resolveMorningSleep(
    [...sleeps, versionedCandidate],
    options.dayStartHour,
    options.referenceDate ??
      new Date(candidate.endedAt ?? candidate.startedAt),
    options.continuationAllowanceMinutes,
    options.timeZone
  );
  if (resolution.continuations.includes(versionedCandidate))
    return "confirmed_night_continuation";
  if (!resolution.pendingConfirmations.includes(versionedCandidate))
    return null;

  const startedAt = new Date(candidate.startedAt).getTime();
  const wokeAt = Math.max(
    ...sleeps
      .filter((sleep) => !sleep.deleted && sleep.endedAt)
      .map((sleep) => new Date(sleep.endedAt!).getTime())
      .filter((endedAt) => endedAt <= startedAt)
  );
  if (!Number.isFinite(wokeAt)) return "confirmed_first_nap";
  const wall = zonedWallTime(options.timeZone);
  const wokeHour = wall ? wall(new Date(wokeAt)).hour : new Date(wokeAt).getHours();
  if (wokeHour < IMPORTED_NIGHT_WAKING_END_HOUR)
    return "confirmed_night_continuation";
  if (wokeHour >= IMPORTED_DAY_WAKING_HOUR) return "confirmed_first_nap";
  return minutesBetween(new Date(wokeAt), new Date(startedAt)) <
    Math.max(options.firstWakeWindowMinutes ?? 0, IMPORTED_NIGHT_WAKING_MINUTES)
    ? "confirmed_night_continuation"
    : "confirmed_first_nap";
}

function hourToDate(
  fractionalHour: number,
  referenceDate: Date,
  timeZone?: string
): Date {
  const hours = Math.floor(fractionalHour);
  const minutes = Math.round((fractionalHour - hours) * 60);
  const wall = zonedWallTime(timeZone);
  if (wall) {
    const { year, month, day } = wall(referenceDate);
    const target = Date.UTC(year, month - 1, day, hours, minutes);
    let guess = target;
    // Two passes settle the zone offset, including across a daylight-saving change.
    for (let pass = 0; pass < 2; pass++) {
      const seen = wall(new Date(guess));
      guess = target - (Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second) - guess);
    }
    return new Date(guess);
  }
  const date = new Date(referenceDate);
  date.setHours(0, 0, 0, 0);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

function dateToFractionalHour(date: Date): number {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

function minutesBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / (1000 * 60);
}

function isDaytimeSleep(
  startedAt: Date,
  endedAt: Date,
  dayStartHour: number,
  dayEndHour: number
): boolean {
  const startMs = startedAt.getTime();
  const endMs = endedAt.getTime();
  const totalMs = endMs - startMs;
  if (totalMs <= 0) return true;

  let dayMs = 0;
  let cursor = startMs;

  while (cursor < endMs) {
    const cursorDate = new Date(cursor);
    const hour = cursorDate.getHours() + cursorDate.getMinutes() / 60;
    const isDay = hour >= dayStartHour && hour < dayEndHour;

    let nextBoundaryMs: number;
    if (isDay) {
      const endOfDay = new Date(cursorDate);
      endOfDay.setHours(Math.floor(dayEndHour), Math.round((dayEndHour % 1) * 60), 0, 0);
      nextBoundaryMs = endOfDay.getTime();
    } else {
      if (hour < dayStartHour) {
        const startOfDay = new Date(cursorDate);
        startOfDay.setHours(Math.floor(dayStartHour), Math.round((dayStartHour % 1) * 60), 0, 0);
        nextBoundaryMs = startOfDay.getTime();
      } else {
        const nextDayStart = new Date(cursorDate);
        nextDayStart.setDate(nextDayStart.getDate() + 1);
        nextDayStart.setHours(Math.floor(dayStartHour), Math.round((dayStartHour % 1) * 60), 0, 0);
        nextBoundaryMs = nextDayStart.getTime();
      }
    }

    const segmentEnd = Math.min(nextBoundaryMs, endMs);
    if (isDay) {
      dayMs += segmentEnd - cursor;
    }
    cursor = segmentEnd;
  }

  return dayMs >= totalMs / 2;
}

export function processSleepData(
  sleeps: StoredSleepEntry[],
  mergeThreshold: number = SLEEP_MERGE_THRESHOLD_MINUTES,
  minDuration: number = 15
): ProcessedSleep[] {
  const completed = unionCompletedSleepIntervals(sleeps)
    .filter((s) => s.endedAt)
    .map((s) => ({
      startedAt: new Date(s.startedAt),
      endedAt: new Date(s.endedAt!),
      durationMinutes:
        (new Date(s.endedAt!).getTime() - new Date(s.startedAt).getTime()) /
        (1000 * 60),
      morningClassification: s.morningClassification,
      morningClassificationVersion: s.morningClassificationVersion,
    }))
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

  if (completed.length === 0) return [];

  const merged: ProcessedSleep[] = [completed[0]];

  for (let i = 1; i < completed.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = completed[i];
    const gap = minutesBetween(prev.endedAt, curr.startedAt);

    if (gap <= mergeThreshold) {
      if (curr.endedAt > prev.endedAt) {
        prev.endedAt = curr.endedAt;
      }
      prev.durationMinutes = minutesBetween(prev.startedAt, prev.endedAt);
    } else {
      merged.push({ ...curr });
    }
  }

  return merged.filter((s) => s.durationMinutes >= minDuration);
}

function getDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function areDatesConsecutive(dates: string[]): boolean {
  for (let i = 1; i < dates.length; i++) {
    const prev = new Date(dates[i - 1] + "T12:00:00");
    const curr = new Date(dates[i] + "T12:00:00");
    const diffDays = (curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24);
    if (Math.round(diffDays) !== 1) return false;
  }
  return true;
}

export function groupSleepsByDay(
  sleeps: ProcessedSleep[],
  dayStartHour: number,
  dayEndHour: number,
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES
): ProcessedDay[] {
  const sorted = [...sleeps].sort(
    (a, b) => a.startedAt.getTime() - b.startedAt.getTime()
  );

  const dates = new Set<string>();
  for (const sleep of sorted) {
    dates.add(getDayKey(sleep.startedAt));
    dates.add(getDayKey(sleep.endedAt));
  }

  const dayMap = new Map<string, ProcessedDay>();

  for (const dateStr of dates) {
    const referenceDate = new Date(`${dateStr}T12:00:00`);
    referenceDate.setHours(23, 59, 59, 999);
    const morning = resolveMorningSleep(
      sorted,
      dayStartHour,
      referenceDate,
      continuationAllowanceMinutes
    );
    const morningWakeTime = morning.morningWakeTime;
    const naps: ProcessedSleep[] = [];
    let bedtime: Date | null = null;

    for (const sleep of sorted) {
      if (getDayKey(sleep.startedAt) !== dateStr || !morningWakeTime) continue;
      if (sleep.startedAt.getTime() <= morningWakeTime.getTime()) continue;

      const startedAtMs = sleep.startedAt.getTime();
      const isEarlyWindow = startedAtMs >= morning.anchor.getTime()
        && startedAtMs < morning.dayStart.getTime();
      const isDay = isEarlyWindow || isDaytimeSleep(
        sleep.startedAt,
        sleep.endedAt,
        dayStartHour,
        dayEndHour
      );

      if (!morning.continuations.includes(sleep) && isDay) {
        naps.push(sleep);
      }

      if (!isDay && sleep.durationMinutes > 120) {
        if (!bedtime || startedAtMs < bedtime.getTime()) {
          bedtime = sleep.startedAt;
        }
      }
    }

    if (morningWakeTime && naps.length > 0) {
      naps.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
      dayMap.set(dateStr, {
        date: dateStr,
        morningWakeTime,
        naps,
        bedtime,
      });
    }
  }

  return Array.from(dayMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
}

export function computeSleepModel(
  sleeps: ProcessedSleep[],
  dayStartHour: number,
  dayEndHour: number,
  babyAgeMonths: number = 0,
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES
): SleepPredictionModel | null {
  const days = groupSleepsByDay(
    sleeps,
    dayStartHour,
    dayEndHour,
    continuationAllowanceMinutes
  );

  const minNaps = babyAgeMonths >= 13 ? 1 : 2;
  const qualifyingDays = days.filter((d) => d.naps.length >= minNaps);
  const last7 = qualifyingDays.slice(-7);

  if (last7.length === 0) return null;

  const startRelativePools: Record<string, number[]> = {};
  const penultimatePool: number[] = [];
  const bedtimePool: number[] = [];
  const allNapDurations: number[] = [];
  const napCountDist: Record<number, number> = {};

  const todayStr = getDayKey(new Date());

  for (const day of last7) {
    const isToday = day.date === todayStr;
    const napCount = day.naps.length;
    if (!isToday) {
      napCountDist[napCount] = (napCountDist[napCount] || 0) + 1;
    }

    for (const nap of day.naps) {
      allNapDurations.push(nap.durationMinutes);
    }

    const wakeWindows: { position: number; minutes: number }[] = [];

    const firstNapGap = minutesBetween(day.morningWakeTime, day.naps[0].startedAt);
    wakeWindows.push({ position: 0, minutes: firstNapGap });

    for (let i = 1; i < day.naps.length; i++) {
      const gap = minutesBetween(day.naps[i - 1].endedAt, day.naps[i].startedAt);
      wakeWindows.push({ position: i, minutes: gap });
    }

    const penultimatePosition = napCount - 1;

    for (const ww of wakeWindows) {
      const isPenultimate = ww.position === penultimatePosition;

      if (isPenultimate) {
        penultimatePool.push(ww.minutes);
      } else {
        const key = String(ww.position);
        if (!startRelativePools[key]) startRelativePools[key] = [];
        startRelativePools[key].push(ww.minutes);
      }
    }

    if (day.bedtime) {
      const lastNap = day.naps[day.naps.length - 1];
      const bedtimeGap = minutesBetween(lastNap.endedAt, day.bedtime);
      bedtimePool.push(bedtimeGap);
    }
  }

  const startRelativeMedians: Record<string, number> = {};
  for (const [pos, values] of Object.entries(startRelativePools)) {
    startRelativeMedians[pos] = median(values);
  }

  const allStartRelativeValues = Object.values(startRelativePools).flat();
  const overallStartRelativeMedian =
    allStartRelativeValues.length > 0 ? median(allStartRelativeValues) : 60;

  for (const pos of Object.keys(startRelativeMedians)) {
    if (startRelativePools[pos].length === 0) {
      startRelativeMedians[pos] = overallStartRelativeMedian;
    }
  }

  if (Object.keys(napCountDist).length === 0) {
    for (const day of last7) {
      const napCount = day.naps.length;
      napCountDist[napCount] = (napCountDist[napCount] || 0) + 1;
    }
  }

  const napCounts = Object.entries(napCountDist)
    .map(([count, freq]) => ({ count: Number(count), freq }))
    .sort((a, b) => b.freq - a.freq || b.count - a.count);

  let primaryNapCount: number;

  const topFreq = napCounts[0].freq;
  const tied = napCounts.filter(n => n.freq === topFreq);
  if (tied.length > 1) {
    const pastDays = last7.filter(d => d.date !== todayStr);
    const mostRecentDay = pastDays[pastDays.length - 1];
    primaryNapCount = mostRecentDay ? mostRecentDay.naps.length : tied[0].count;
  } else {
    primaryNapCount = napCounts[0].count;
  }

  const medianBedtimeStart = computeMedianBedtimeStart(sleeps, last7, dayStartHour, dayEndHour);

  const localToday = getDayKey(new Date());
  const pastWeek = qualifyingDays.filter((d) => d.date !== localToday).slice(-STABLE_NAP_COUNT_DAYS);
  const stableNapCount =
    pastWeek.length === STABLE_NAP_COUNT_DAYS &&
    pastWeek.every((d) => d.naps.length === pastWeek[0].naps.length)
      ? pastWeek[0].naps.length
      : null;

  const result: SleepPredictionModel = {
    primaryNapCount,
    secondaryNapCount: null,
    startRelativeWakeWindows: startRelativeMedians,
    penultimateWakeWindow: penultimatePool.length > 0 ? median(penultimatePool) : 60,
    bedtimeWakeWindow: bedtimePool.length > 0 ? median(bedtimePool) : 120,
    medianNapDuration: allNapDurations.length > 0 ? median(allNapDurations) : 45,
    napCountDistribution: napCountDist,
    medianBedtimeStart,
    stableNapCount,
  };
  return result;
}

export function getQualifyingDayCount(
  sleeps: ProcessedSleep[],
  dayStartHour: number,
  dayEndHour: number,
  babyAgeMonths: number,
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES
): number {
  const days = groupSleepsByDay(
    sleeps,
    dayStartHour,
    dayEndHour,
    continuationAllowanceMinutes
  );
  const minNaps = babyAgeMonths >= 13 ? 1 : 2;
  return days.filter((d) => d.naps.length >= minNaps).length;
}

export function predictNextSleep(
  model: SleepPredictionModel,
  selectedNapCount: number,
  completedNapsToday: number,
  lastWakeTime: Date,
  dayEndHour: number,
  dayStartHour?: number,
  referenceDate?: Date,
  lastSleepDurationMinutes?: number,
  previousProperWakeTime?: Date
): SleepPrediction | null {
  const ref = referenceDate || lastWakeTime;
  const anchorHour = model.medianBedtimeStart ?? dayEndHour;
  const anchorTime = hourToDate(anchorHour, ref);
  const dayEndTime = hourToDate(dayEndHour, ref);

  if (completedNapsToday >= selectedNapCount) {
    return predictAfterAllNaps(model, completedNapsToday, lastWakeTime, anchorTime, dayEndTime);
  }

  const candidateBedtime = new Date(
    lastWakeTime.getTime() + model.bedtimeWakeWindow * 60 * 1000
  );
  const bedtimeFits = isInBedtimeZone(candidateBedtime, anchorTime, dayEndTime);

  let candidateFromProper: Date | null = null;
  let properNapFits = false;
  if (
    lastSleepDurationMinutes !== undefined &&
    lastSleepDurationMinutes < SHORT_NAP_THRESHOLD_MINUTES &&
    previousProperWakeTime
  ) {
    candidateFromProper = new Date(
      previousProperWakeTime.getTime() + model.bedtimeWakeWindow * 60 * 1000
    );
    const gapFromShortNap = (candidateFromProper.getTime() - lastWakeTime.getTime()) / 60000;
    properNapFits = isInBedtimeZone(candidateFromProper, anchorTime, dayEndTime)
      && gapFromShortNap >= SHORT_NAP_BEDTIME_MIN_GAP_MINUTES;
  }

  if (properNapFits && bedtimeFits && candidateFromProper) {
    const cappedFromProper = capBedtime(candidateFromProper, anchorTime);
    const cappedFromShort = capBedtime(candidateBedtime, anchorTime);
    const distProper = Math.abs(cappedFromProper.getTime() - anchorTime.getTime());
    const distShort = Math.abs(cappedFromShort.getTime() - anchorTime.getTime());
    const result = distProper <= distShort ? cappedFromProper : cappedFromShort;
    return { predictedTime: result, type: "bedtime" };
  }

  if (properNapFits && candidateFromProper) {
    return { predictedTime: capBedtime(candidateFromProper, anchorTime), type: "bedtime" };
  }

  if (bedtimeFits) {
    return { predictedTime: capBedtime(candidateBedtime, anchorTime), type: "bedtime" };
  }

  const position = completedNapsToday;
  let wakeWindowMinutes: number;

  // A one-nap baby keeps the usual wait: there is no shorter one to use after an early waking.
  const isShortWaitAfterEarlyWake = position === 0
    && selectedNapCount > 1
    && dayStartHour !== undefined
    && isBeforeDayStart(lastWakeTime, dayStartHour);
  if (isShortWaitAfterEarlyWake) {
    wakeWindowMinutes = getShortestWakeWindow(model);
  } else if (position === selectedNapCount - 1) {
    wakeWindowMinutes = model.penultimateWakeWindow;
  } else {
    const key = String(position);
    wakeWindowMinutes =
      model.startRelativeWakeWindows[key] ?? getFallbackWakeWindow(model);
  }

  const predictedNapStart = new Date(
    lastWakeTime.getTime() + wakeWindowMinutes * 60 * 1000
  );

  if (isInBedtimeZone(predictedNapStart, anchorTime, dayEndTime)) {
    const bedtimeWW = Math.max(wakeWindowMinutes, model.bedtimeWakeWindow);
    const bedtime = new Date(
      lastWakeTime.getTime() + bedtimeWW * 60 * 1000
    );
    return { predictedTime: capBedtime(bedtime, anchorTime), type: "bedtime" };
  }

  return { predictedTime: predictedNapStart, type: "nap" };
}

function predictAfterAllNaps(
  model: SleepPredictionModel,
  completedNapsToday: number,
  lastWakeTime: Date,
  anchorTime: Date,
  dayEndTime?: Date
): SleepPrediction {
  const candidateBedtime = new Date(
    lastWakeTime.getTime() + model.bedtimeWakeWindow * 60 * 1000
  );

  if (
    !isInBedtimeZone(candidateBedtime, anchorTime, dayEndTime) &&
    !isUsualNapCountDone(model, completedNapsToday, lastWakeTime, anchorTime)
  ) {
    const fallbackWW = getFallbackWakeWindow(model);
    const extraNapStart = new Date(
      lastWakeTime.getTime() + fallbackWW * 60 * 1000
    );

    if (!isInBedtimeZone(extraNapStart, anchorTime, dayEndTime)) {
      return { predictedTime: extraNapStart, type: "nap" };
    }

    const bedtimeWW = Math.max(fallbackWW, model.bedtimeWakeWindow);
    const bedtime = new Date(
      lastWakeTime.getTime() + bedtimeWW * 60 * 1000
    );
    return { predictedTime: capBedtime(bedtime, anchorTime), type: "bedtime" };
  }

  const bedtime = new Date(
    lastWakeTime.getTime() + model.bedtimeWakeWindow * 60 * 1000
  );
  return { predictedTime: capBedtime(bedtime, anchorTime), type: "bedtime" };
}

export const BEDTIME_ZONE_MINUTES = 30;
const MAX_BEDTIME_OFFSET_MINUTES = 45;
const SHORT_NAP_THRESHOLD_MINUTES = 20;
const SHORT_NAP_BEDTIME_MIN_GAP_MINUTES = 45;
const TIER1_MIN_DURATION_MINUTES = 90;
const TIER2_MIN_DURATION_MINUTES = 120;
const TIER2_MAX_BEFORE_MINUTES = 90;
const MIN_DAYS_FOR_MEDIAN_BEDTIME = 3;
const DRIFT_TIER_BEFORE_MINUTES = 120;
const DRIFT_TIER_MIN_DURATION_MINUTES = 180;
const LATEST_HOUR = 23;

export function findFirstQualifyingNightSleep(
  sleeps: ProcessedSleep[],
  dayEndHour: number,
  referenceDate: Date
): ProcessedSleep | null {
  const dayEndTime = hourToDate(dayEndHour, referenceDate);
  const tier2Start = new Date(dayEndTime.getTime() - TIER2_MAX_BEFORE_MINUTES * 60 * 1000);
  const tier1Start = new Date(dayEndTime.getTime() - BEDTIME_ZONE_MINUTES * 60 * 1000);

  const candidates = sleeps
    .filter(s => s.startedAt.getTime() >= tier2Start.getTime())
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

  for (const sleep of candidates) {
    const startTime = sleep.startedAt.getTime();
    if (startTime >= tier1Start.getTime()) {
      if (sleep.durationMinutes >= TIER1_MIN_DURATION_MINUTES) return sleep;
    } else {
      if (sleep.durationMinutes >= TIER2_MIN_DURATION_MINUTES) return sleep;
    }
  }
  return null;
}

function computeMedianBedtimeStart(
  sleeps: ProcessedSleep[],
  days: ProcessedDay[],
  dayStartHour: number,
  dayEndHour: number
): number | null {
  const bedtimeStartHours: number[] = [];

  for (const day of days) {
    const refDate = new Date(day.morningWakeTime);
    refDate.setHours(0, 0, 0, 0);
    const nextDate = new Date(refDate);
    nextDate.setDate(nextDate.getDate() + 1);
    // From the next morning window on, a sleep belongs to the next day.
    const searchEnd = getMorningWindow(nextDate, dayStartHour).start.getTime();

    const sleepsAfterMorning = sleeps.filter(
      s => s.startedAt.getTime() > day.morningWakeTime.getTime()
        && s.startedAt.getTime() < searchEnd
    );

    const nightSleep = findFirstQualifyingNightSleep(sleepsAfterMorning, dayEndHour, refDate);
    if (nightSleep) {
      const hour = dateToFractionalHour(nightSleep.startedAt);
      // A bedtime after midnight counts on from 24, so 00:15 is 24.25.
      bedtimeStartHours.push(nightSleep.startedAt.getTime() >= nextDate.getTime() ? hour + 24 : hour);
    }
  }

  if (bedtimeStartHours.length < MIN_DAYS_FOR_MEDIAN_BEDTIME) return null;
  return median(bedtimeStartHours);
}

function capBedtime(predictedTime: Date, anchorTime: Date): Date {
  const maxTime = new Date(anchorTime.getTime() + MAX_BEDTIME_OFFSET_MINUTES * 60 * 1000);
  return predictedTime.getTime() > maxTime.getTime() ? maxTime : predictedTime;
}

const DAY_END_ANCHOR_MAX_DISTANCE_MINUTES = 90;
const STABLE_NAP_COUNT_DAYS = 7;
const EXTRA_NAP_GAP_MULTIPLIER = 1.5;

function isInBedtimeZone(time: Date, anchorTime: Date, dayEndTime?: Date): boolean {
  const minutesBefore = (anchorTime.getTime() - time.getTime()) / 60000;
  if (minutesBefore < BEDTIME_ZONE_MINUTES) return true;

  if (dayEndTime) {
    const dayEndToAnchorMinutes = (anchorTime.getTime() - dayEndTime.getTime()) / 60000;
    if (dayEndToAnchorMinutes >= 0 && dayEndToAnchorMinutes <= DAY_END_ANCHOR_MAX_DISTANCE_MINUTES && time.getTime() >= dayEndTime.getTime()) {
      return true;
    }
  }

  return false;
}

/**
 * After a week on the same nap count, an early end to the last nap means an earlier bedtime,
 * not an extra nap. A very long stretch to bedtime still allows one (young babies' catnaps).
 */
function isUsualNapCountDone(
  model: SleepPredictionModel,
  completedNapsToday: number,
  lastWakeTime: Date,
  anchorTime: Date
): boolean {
  if (model.stableNapCount == null || completedNapsToday < model.stableNapCount) return false;
  const minutesToUsualBedtime = minutesBetween(lastWakeTime, anchorTime);
  return minutesToUsualBedtime <= model.bedtimeWakeWindow * EXTRA_NAP_GAP_MULTIPLIER;
}

function getFallbackWakeWindow(model: SleepPredictionModel): number {
  const values = Object.values(model.startRelativeWakeWindows);
  return values.length > 0 ? median(values) : 60;
}

function getShortestWakeWindow(model: SleepPredictionModel): number {
  const values = Object.values(model.startRelativeWakeWindows);
  return values.length > 0 ? Math.min(...values) : 60;
}

function isBeforeDayStart(time: Date, dayStartHour: number): boolean {
  const hour = time.getHours() + time.getMinutes() / 60;
  return hour < dayStartHour;
}

/** The suggestion for a usual time, or null when the settings would refuse it. */
function buildDriftSuggestion(
  type: DriftDetectionResult["type"],
  exactHour: number,
  dayStartHour: number,
  dayEndHour: number
): DriftDetectionResult | null {
  // A bedtime after midnight, counted on from 24, cannot be a day end.
  if (type === "bedtime" && (exactHour < 12 || exactHour >= 24)) return null;

  // 23:30 and later stays 23:00. A day start that late is refused below.
  const suggestedHour = Math.min(Math.round(exactHour), LATEST_HOUR);
  const currentHour = type === "bedtime" ? dayEndHour : dayStartHour;
  const newDayStart = type === "bedtime" ? dayStartHour : suggestedHour;
  const newDayEnd = type === "bedtime" ? suggestedHour : dayEndHour;
  if (suggestedHour === currentHour || newDayStart >= newDayEnd) return null;

  return { type, suggestedHour, exactHour, currentHour };
}

/**
 * True when the caregiver already said no to this suggestion. Dismissals saved by earlier app
 * versions hold a half hour, or a time with minutes, so the usual times are compared too: one
 * that only rounds to another hour is not a new suggestion.
 */
export function isDriftDismissed(
  drift: DriftDetectionResult,
  dismissed: { type: string; suggestedHour: number } | null
): boolean {
  if (!dismissed || dismissed.type !== drift.type) return false;
  return (
    Math.round(dismissed.suggestedHour) === drift.suggestedHour ||
    Math.abs(dismissed.suggestedHour - drift.exactHour) < 0.5
  );
}

export function detectBedtimeDrift(
  sleeps: ProcessedSleep[],
  dayStartHour: number,
  dayEndHour: number,
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES
): DriftDetectionResult | null {
  const days = groupSleepsByDay(
    sleeps,
    dayStartHour,
    dayEndHour,
    continuationAllowanceMinutes
  );
  if (days.length < 5) return null;

  const last5 = days.slice(-5);

  if (!areDatesConsecutive(last5.map((d) => d.date))) return null;

  const bedtimeHours: number[] = [];

  for (let i = 0; i < last5.length; i++) {
    const day = last5[i];
    const nextDayMorning = i + 1 < last5.length
      ? last5[i + 1].morningWakeTime
      : null;

    const daySleeps = sleeps.filter((s) => {
      if (s.startedAt.getTime() <= day.morningWakeTime.getTime()) return false;
      if (nextDayMorning && s.startedAt.getTime() >= nextDayMorning.getTime()) return false;
      return true;
    });
    const refDate = new Date(day.morningWakeTime);
    refDate.setHours(0, 0, 0, 0);

    let nightSleep = findFirstQualifyingNightSleep(daySleeps, dayEndHour, refDate);

    if (!nightSleep) {
      const driftTierStart = new Date(hourToDate(dayEndHour, refDate).getTime() - DRIFT_TIER_BEFORE_MINUTES * 60 * 1000);
      nightSleep = daySleeps
        .filter((s) => s.startedAt.getTime() >= driftTierStart.getTime() && s.durationMinutes >= DRIFT_TIER_MIN_DURATION_MINUTES)
        .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())[0] ?? null;
    }
    if (!nightSleep) return null;

    const hour = dateToFractionalHour(nightSleep.startedAt);
    // A bedtime after midnight counts on from 24, so 00:15 is 24.25.
    bedtimeHours.push(getDayKey(nightSleep.startedAt) === getDayKey(refDate) ? hour : hour + 24);
  }

  const allDrifted = bedtimeHours.every((h) => Math.abs(dayEndHour - h) >= 1);
  if (!allDrifted) return null;

  return buildDriftSuggestion("bedtime", median(bedtimeHours), dayStartHour, dayEndHour);
}

function getRecordedMorningDays(
  sleeps: ProcessedSleep[],
  dayStartHour: number,
  dayEndHour: number,
  continuationAllowanceMinutes: number
): ProcessedDay[] {
  const groupedDays = new Map(
    groupSleepsByDay(
      sleeps,
      dayStartHour,
      dayEndHour,
      continuationAllowanceMinutes
    )
      .map((day) => [day.date, day])
  );
  const dates = new Set<string>();

  for (const sleep of sleeps) {
    dates.add(getDayKey(sleep.startedAt));
    dates.add(getDayKey(sleep.endedAt));
  }

  return [...dates]
    .sort()
    .flatMap((date) => {
      const referenceDate = new Date(`${date}T12:00:00`);
      referenceDate.setHours(23, 59, 59, 999);
      const morningWakeTime = resolveMorningSleep(
        sleeps,
        dayStartHour,
        referenceDate,
        continuationAllowanceMinutes
      ).morningWakeTime;
      if (!morningWakeTime) return [];

      const groupedDay = groupedDays.get(date);
      return [{
        date,
        morningWakeTime,
        naps: groupedDay?.naps ?? [],
        bedtime: groupedDay?.bedtime ?? null,
      }];
    });
}

export function detectMorningDrift(
  sleeps: ProcessedSleep[],
  dayStartHour: number,
  dayEndHour: number,
  birthDate: Date,
  referenceDate: Date = new Date(),
  continuationAllowanceMinutes: number = SLEEP_MERGE_THRESHOLD_MINUTES
): DriftDetectionResult | null {
  const ageGroup = getSleepAgeGroupForBaby(birthDate, referenceDate);
  const firstWakeWindow = ageGroup
    ? WAKE_WINDOW_PROGRESSIONS[ageGroup.label]?.windows[0]
    : undefined;
  if (firstWakeWindow === undefined) return null;

  const days = getRecordedMorningDays(
    sleeps,
    dayStartHour,
    dayEndHour,
    continuationAllowanceMinutes
  ).slice(-7);
  const qualifyingWakeHours = days
    .filter((day) => {
      const firstNap = day.naps[0];
      if (!firstNap) return false;

      const configuredDayStart = hourToDate(dayStartHour, day.morningWakeTime);
      const minutesEarly = minutesBetween(day.morningWakeTime, configuredDayStart);
      const firstWakeWindowMinutes = minutesBetween(
        day.morningWakeTime,
        firstNap.startedAt
      );

      return minutesEarly >= 60
        && firstWakeWindowMinutes >= firstWakeWindow - 15;
    })
    .map((day) => dateToFractionalHour(day.morningWakeTime));

  if (qualifyingWakeHours.length < 5) return null;

  return buildDriftSuggestion(
    "morning",
    median(qualifyingWakeHours),
    dayStartHour,
    dayEndHour
  );
}

export function getAgeFallbackModel(
  birthDate: Date,
  now: Date = new Date()
): SleepPredictionModel | null {
  const progression = getStarterWakeWindows(birthDate, now);
  if (!progression) return null;

  const startRelativeWakeWindows: Record<string, number> = {};
  for (let i = 0; i < progression.windows.length - 1; i++) {
    startRelativeWakeWindows[String(i)] = progression.windows[i];
  }

  const lastWindowIndex = progression.windows.length - 1;

  return {
    primaryNapCount: progression.napCount,
    secondaryNapCount: null,
    startRelativeWakeWindows,
    penultimateWakeWindow: progression.windows[lastWindowIndex - 1] ?? progression.windows[0],
    bedtimeWakeWindow: progression.windows[lastWindowIndex],
    medianNapDuration: 45,
    napCountDistribution: { [progression.napCount]: 7 },
    medianBedtimeStart: null,
  };
}
