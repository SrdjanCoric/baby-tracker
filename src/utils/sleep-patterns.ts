import type { StoredSleepEntry } from "@/services/sleep-storage";
import {
  joinContinuedNaps,
  unionCompletedSleepIntervals,
} from "@/utils/sleep-intervals";
import { getCompletedSleepDayWindow } from "@/utils/sleep-summary-window";
import { zonedWallTime } from "@/utils/zoned-time";

export interface DayBlock {
  topPx: number;
  heightPx: number;
  type: "nap" | "night";
  durationSeconds: number;
  startedAt: string;
}

export interface DayViewData {
  dateLabel: string;
  date: Date;
  blocks: DayBlock[];
  totalSleepSeconds: number;
}

export interface WeekColumn {
  dayLabel: string;
  dateNum: string;
  isToday: boolean;
  blocks: { topFraction: number; heightFraction: number; type: "nap" | "night" }[];
}

export interface SleepSummary {
  avgBedtime: Date | null;
  avgWakeTime: Date | null;
  avgTotalSleepSeconds: number;
  avgNightSleepSeconds: number;
  avgNapsPerDay: number;
  avgNapTimeSeconds: number;
  nappingDays: number;
  napScheduleNappingDays: number;
  napSchedule: NapScheduleSlot[];
  avgNapDurationSeconds: number;
  longestStretchSeconds: number;
  nightWakingsPerNight: number;
  bedtimeTrend: { date: Date; time: Date }[];
  wakeTimeTrend: { date: Date; time: Date }[];
  bedtimeStdDevMinutes: number | null;
  /** One row per finished day of the range, newest first. */
  dailyOverview: DailySleepOverviewRow[];
}

export interface DailySleepOverviewRow {
  dateKey: string;
  date: Date;
  napSeconds: number;
  nightSeconds: number;
  napCount: number;
  totalSeconds: number;
}

export interface NapScheduleSlot {
  ordinal: number;
  avgDurationSeconds: number;
  avgStartTime: Date;
  occurrenceCount: number;
}

export interface DailySleepBar {
  label: string;
  dateKey: string;
  nightHours: number;
  napHours: number;
}

const HOURS_IN_DAY = 24;
const MIN_BLOCK_PX = 4;

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getSleepDate(now: Date = new Date(), dayStartHour: number = 6): Date {
  const adjusted = new Date(now);
  if (adjusted.getHours() < dayStartHour) {
    adjusted.setDate(adjusted.getDate() - 1);
  }
  adjusted.setHours(0, 0, 0, 0);
  return adjusted;
}

export function sleepDayKey(date: Date, dayStartHour: number): string {
  const d = new Date(date);
  if (d.getHours() < dayStartHour) {
    d.setDate(d.getDate() - 1);
  }
  return localDateKey(d);
}

export function classifySleepType(
  hour: number,
  dayStartHour: number,
  dayEndHour: number
): "nap" | "night" {
  if (dayStartHour <= dayEndHour) {
    return hour >= dayStartHour && hour < dayEndHour ? "nap" : "night";
  }
  return hour >= dayStartHour || hour < dayEndHour ? "nap" : "night";
}

function getNextTypeBoundary(from: Date, dayStartHour: number, dayEndHour: number): Date {
  const b1 = new Date(from);
  b1.setHours(dayStartHour, 0, 0, 0);
  if (b1 <= from) b1.setDate(b1.getDate() + 1);

  const b2 = new Date(from);
  b2.setHours(dayEndHour, 0, 0, 0);
  if (b2 <= from) b2.setDate(b2.getDate() + 1);

  return b1 < b2 ? b1 : b2;
}

export function splitSleepAtDayBoundary(
  sleep: StoredSleepEntry,
  dayStartHour: number,
  dayEndHour: number
): { dateKey: string; seconds: number; type: "nap" | "night" }[] {
  const start = new Date(sleep.startedAt);
  const end = sleep.endedAt ? new Date(sleep.endedAt) : null;
  if (!end) return [];

  const result: { dateKey: string; seconds: number; type: "nap" | "night" }[] = [];

  let segStart = start;
  while (segStart < end) {
    const nextBoundary = getNextTypeBoundary(segStart, dayStartHour, dayEndHour);
    const segEnd = nextBoundary < end ? nextBoundary : end;
    const seconds = Math.floor((segEnd.getTime() - segStart.getTime()) / 1000);

    if (seconds > 0) {
      result.push({
        dateKey: sleepDayKey(segStart, dayStartHour),
        seconds,
        type: classifySleepType(segStart.getHours(), dayStartHour, dayEndHour),
      });
    }

    segStart = segEnd;
  }

  return result;
}

function sleepClock(timeZone?: string) {
  // Invalid export zones retain the device-time behavior used by older readers.
  const wall = zonedWallTime(timeZone);
  const parts = (date: Date) =>
    wall
      ? wall(date)
      : {
          hour: date.getHours(),
          minute: date.getMinutes(),
          second: date.getSeconds(),
        };
  return {
    hour: (date: Date) => parts(date).hour,
    nextBoundary: (from: Date, dayStartHour: number, dayEndHour: number) => {
      if (!wall)
        return getNextTypeBoundary(from, dayStartHour, dayEndHour);
      let candidate = from;
      while (true) {
        const { minute, second } = parts(candidate);
        candidate = new Date(
          candidate.getTime() +
            (60 - minute) * 60000 -
            second * 1000 -
            candidate.getMilliseconds()
        );
        const next = parts(candidate);
        // Advance in actual time so repeated or skipped hours follow zone transitions.
        if (
          (next.minute === 0 && (next.hour === dayStartHour || next.hour === dayEndHour)) ||
          classifySleepType(next.hour, dayStartHour, dayEndHour) !==
            classifySleepType(parts(from).hour, dayStartHour, dayEndHour)
        )
          return candidate;
      }
    },
  };
}

export function splitSleepTimeRange(
  startedAt: Date,
  endedAt: Date,
  dayStartHour: number,
  dayEndHour: number,
  timeZone?: string
): {
  startedAt: Date;
  endedAt: Date;
  type: "nap" | "night";
  durationSeconds: number;
}[] {
  const result: {
    startedAt: Date;
    endedAt: Date;
    type: "nap" | "night";
    durationSeconds: number;
  }[] = [];

  const clock = sleepClock(timeZone);
  let segStart = startedAt;
  while (segStart < endedAt) {
    const nextBoundary = clock.nextBoundary(segStart, dayStartHour, dayEndHour);
    const segEnd = nextBoundary < endedAt ? nextBoundary : endedAt;
    const durationSeconds = Math.floor(
      (segEnd.getTime() - segStart.getTime()) / 1000
    );

    if (durationSeconds > 0) {
      result.push({
        startedAt: new Date(segStart),
        endedAt: new Date(segEnd),
        type: classifySleepType(clock.hour(segStart), dayStartHour, dayEndHour),
        durationSeconds,
      });
    }

    segStart = segEnd;
  }

  return result;
}

const RECLASSIFY_THRESHOLD_SECONDS = 30 * 60;

export function classifySleepByTimeRange(
  startedAt: Date,
  endedAt: Date,
  dayStartHour: number,
  dayEndHour: number,
  timeZone?: string
): "nap" | "night" {
  const startType = classifySleepType(
    sleepClock(timeZone).hour(startedAt),
    dayStartHour,
    dayEndHour
  );
  const segments = splitSleepTimeRange(
    startedAt,
    endedAt,
    dayStartHour,
    dayEndHour,
    timeZone
  );

  let napSeconds = 0;
  let nightSeconds = 0;
  for (const seg of segments) {
    if (seg.type === "nap") napSeconds += seg.durationSeconds;
    else nightSeconds += seg.durationSeconds;
  }

  const otherType = startType === "nap" ? "night" : "nap";
  const otherSeconds = otherType === "nap" ? napSeconds : nightSeconds;
  const startSeconds = startType === "nap" ? napSeconds : nightSeconds;

  if (
    otherSeconds > RECLASSIFY_THRESHOLD_SECONDS &&
    otherSeconds > startSeconds
  ) {
    return otherType;
  }
  return startType;
}

/**
 * Sleeps that start on or after this local day show the type they were saved with.
 * Earlier sleeps were typed from the hour their timer started, which saved many
 * long nights as naps, so they keep the clock rule.
 */
export const SAVED_SLEEP_TYPE_SHOWN_FROM = new Date(2026, 10, 26);

/**
 * The nap or night type every sleep screen shows for a sleep.
 * A parent's answer to the morning question always decides. Otherwise a sleep
 * from SAVED_SLEEP_TYPE_SHOWN_FROM on shows its saved type, and an older sleep
 * or one without a saved type is classified by the clock.
 * Predictions do not use this; they keep their own rule.
 */
export function resolveDisplayedSleepType(
  sleep: Pick<StoredSleepEntry, "type" | "morningClassification">,
  startedAt: Date,
  endedAt: Date,
  dayStartHour: number,
  dayEndHour: number,
  timeZone?: string
): "nap" | "night" {
  if (sleep.morningClassification === "confirmed_first_nap") return "nap";
  if (sleep.morningClassification === "confirmed_night_continuation") return "night";
  if (
    startedAt.getTime() >= SAVED_SLEEP_TYPE_SHOWN_FROM.getTime() &&
    (sleep.type === "nap" || sleep.type === "night")
  ) {
    return sleep.type;
  }
  return classifySleepByTimeRange(startedAt, endedAt, dayStartHour, dayEndHour, timeZone);
}

function getDayWindowStart(date: Date, dayStartHour: number = 6): Date {
  const start = new Date(date);
  start.setHours(dayStartHour, 0, 0, 0);
  return start;
}

function getDayWindowEnd(date: Date, dayStartHour: number = 6): Date {
  const end = new Date(date);
  end.setDate(end.getDate() + 1);
  end.setHours(dayStartHour, 0, 0, 0);
  return end;
}

/**
 * Seconds asleep inside one sleep day, which runs from dayStartHour on `date` to the
 * same hour the next day. Overlapping sleeps count once, and a sleep without an end
 * counts up to now.
 */
export function calculateSleepDaySeconds(
  sleeps: readonly StoredSleepEntry[],
  date: Date,
  dayStartHour: number,
  now: Date
): number {
  const windowStartMs = getDayWindowStart(date, dayStartHour).getTime();
  const windowEndMs = getDayWindowEnd(date, dayStartHour).getTime();
  const intervals = unionCompletedSleepIntervals(
    sleeps.map((sleep) =>
      sleep.endedAt ? sleep : { ...sleep, endedAt: now.toISOString() }
    )
  );

  let totalSeconds = 0;
  for (const interval of intervals) {
    const startMs = Math.max(new Date(interval.startedAt).getTime(), windowStartMs);
    const endMs = Math.min(new Date(interval.endedAt!).getTime(), windowEndMs);
    if (endMs > startMs) totalSeconds += Math.floor((endMs - startMs) / 1000);
  }
  return totalSeconds;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

interface ChartSleepSpan {
  start: Date;
  end: Date;
  type: "nap" | "night";
  startedAt: string;
  /** The actual sleeps inside the span; a joined nap has more than one. */
  parts: { start: Date; end: Date }[];
}

/**
 * The sleeps to draw in the Day and Week charts.
 * Types come from resolveDisplayedSleepType. Naps separated by an
 * awake gap of at most the nap continuation time are drawn as one nap, matching
 * the nap counts in the summary. Night sleeps are never joined.
 */
function buildChartSleepSpans(
  sleeps: StoredSleepEntry[],
  now: Date,
  dayStartHour: number,
  dayEndHour: number,
  napContinuationMinutes: number
): ChartSleepSpan[] {
  const maxGapMs = napContinuationMinutes * 60 * 1000;
  const spans: ChartSleepSpan[] = [];

  for (const sleep of unionCompletedSleepIntervals(sleeps)) {
    const start = new Date(sleep.startedAt);
    const end = sleep.endedAt ? new Date(sleep.endedAt) : now;
    const type = resolveDisplayedSleepType(sleep, start, end, dayStartHour, dayEndHour);
    const previous = spans[spans.length - 1];

    if (
      previous &&
      type === "nap" &&
      previous.type === "nap" &&
      start.getTime() - previous.end.getTime() <= maxGapMs
    ) {
      previous.parts.push({ start, end });
      if (end > previous.end) previous.end = end;
      continue;
    }

    spans.push({ start, end, type, startedAt: sleep.startedAt, parts: [{ start, end }] });
  }

  return spans;
}

export function buildDayViewData(
  sleeps: StoredSleepEntry[],
  date: Date,
  pxPerHour: number = 60,
  now: Date = new Date(),
  dayStartHour: number = 6,
  locale: string = "en",
  dayEndHour: number = 19,
  napContinuationMinutes: number = 25
): DayViewData {
  const windowStart = getDayWindowStart(date, dayStartHour);
  const windowEnd = getDayWindowEnd(date, dayStartHour);
  const totalPx = HOURS_IN_DAY * pxPerHour;

  const dateLabel = formatDateLabel(date, now, locale);

  const blocks: DayBlock[] = [];
  const totalWindowMs = HOURS_IN_DAY * 60 * 60 * 1000;

  for (const span of buildChartSleepSpans(
    sleeps,
    now,
    dayStartHour,
    dayEndHour,
    napContinuationMinutes
  )) {
    if (span.end <= windowStart || span.start >= windowEnd) continue;

    const clampedStartMs = Math.max(span.start.getTime(), windowStart.getTime());
    const clampedEndMs = Math.min(span.end.getTime(), windowEnd.getTime());

    const startOffsetMs = clampedStartMs - windowStart.getTime();
    const endOffsetMs = clampedEndMs - windowStart.getTime();

    const topPx = clamp((startOffsetMs / totalWindowMs) * totalPx, 0, totalPx);
    const bottomPx = clamp((endOffsetMs / totalWindowMs) * totalPx, 0, totalPx);
    const heightPx = Math.max(bottomPx - topPx, MIN_BLOCK_PX);

    // Time asleep only: the awake gap inside a joined nap is not counted.
    let durationSeconds = 0;
    for (const part of span.parts) {
      const partStartMs = Math.max(part.start.getTime(), windowStart.getTime());
      const partEndMs = Math.min(part.end.getTime(), windowEnd.getTime());
      if (partEndMs > partStartMs) {
        durationSeconds += Math.floor((partEndMs - partStartMs) / 1000);
      }
    }

    blocks.push({
      topPx,
      heightPx,
      type: span.type,
      durationSeconds,
      startedAt: span.startedAt,
    });
  }

  const totalSleepSeconds = calculateSleepDaySeconds(sleeps, date, dayStartHour, now);

  return { dateLabel, date, blocks, totalSleepSeconds };
}

export function buildWeekViewData(
  sleeps: StoredSleepEntry[],
  weekEndDate: Date,
  now: Date = new Date(),
  dayStartHour: number = 6,
  locale: string = "en",
  dayEndHour: number = 19,
  napContinuationMinutes: number = 25
): WeekColumn[] {
  const columns: WeekColumn[] = [];
  const spans = buildChartSleepSpans(
    sleeps,
    now,
    dayStartHour,
    dayEndHour,
    napContinuationMinutes
  );

  for (let i = 6; i >= 0; i--) {
    const date = new Date(weekEndDate);
    date.setDate(date.getDate() - i);
    date.setHours(0, 0, 0, 0);

    const windowStart = getDayWindowStart(date, dayStartHour);
    const windowEnd = getDayWindowEnd(date, dayStartHour);

    const isCurrentDay =
      date.getDate() === now.getDate() &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear();

    const dayBlocks: WeekColumn["blocks"] = [];

    for (const span of spans) {
      const sleepStart = span.start;
      const sleepEnd = span.end;

      if (sleepEnd <= windowStart || sleepStart >= windowEnd) continue;

      const clampedStart = new Date(Math.max(sleepStart.getTime(), windowStart.getTime()));
      const clampedEnd = new Date(Math.min(sleepEnd.getTime(), windowEnd.getTime()));

      const totalWindowMs = HOURS_IN_DAY * 60 * 60 * 1000;
      const topFraction = clamp(
        (clampedStart.getTime() - windowStart.getTime()) / totalWindowMs,
        0,
        1
      );
      const heightFraction = clamp(
        (clampedEnd.getTime() - clampedStart.getTime()) / totalWindowMs,
        0,
        1 - topFraction
      );

      if (heightFraction > 0) {
        dayBlocks.push({
          topFraction,
          heightFraction,
          type: span.type,
        });
      }
    }

    columns.push({
      dayLabel: date.toLocaleDateString(locale, { weekday: "short" }),
      dateNum: String(date.getDate()),
      isToday: isCurrentDay,
      blocks: dayBlocks,
    });
  }

  return columns;
}

function circularTimeMean(minutesArray: number[]): number {
  const n = minutesArray.length;
  if (n === 0) return 0;

  const MINUTES_IN_DAY = 1440;
  let sinSum = 0;
  let cosSum = 0;

  for (const mins of minutesArray) {
    const angle = (mins / MINUTES_IN_DAY) * 2 * Math.PI;
    sinSum += Math.sin(angle);
    cosSum += Math.cos(angle);
  }

  let meanAngle = Math.atan2(sinSum / n, cosSum / n);
  if (meanAngle < 0) meanAngle += 2 * Math.PI;

  return Math.round((meanAngle / (2 * Math.PI)) * MINUTES_IN_DAY) % MINUTES_IN_DAY;
}

function bedtimeStdDev(minutesArray: number[]): number {
  if (minutesArray.length < 2) return 0;

  const shifted = minutesArray.map((m) => (m < 720 ? m + 1440 : m));

  const mean = shifted.reduce((a, b) => a + b, 0) / shifted.length;
  const variance =
    shifted.reduce((sum, m) => sum + (m - mean) ** 2, 0) / shifted.length;
  return Math.round(Math.sqrt(variance));
}

export function calculateSleepSummary(
  sleeps: StoredSleepEntry[],
  days: number = 7,
  now: Date = new Date(),
  dayStartHour: number = 6,
  dayEndHour: number = 19,
  napContinuationMinutes: number = 25
): SleepSummary {
  const window = getCompletedSleepDayWindow(days, now, dayStartHour);
  const selectedKeys = new Set(window.keys);
  const recentSleeps = unionCompletedSleepIntervals(sleeps)
    .filter((sleep) => {
      if (!sleep.endedAt) return false;
      const start = new Date(sleep.startedAt);
      const end = new Date(sleep.endedAt);
      return start < window.end && end > window.start;
    })
    .map((sleep) => ({
      ...sleep,
      type: resolveDisplayedSleepType(
        sleep,
        new Date(sleep.startedAt),
        new Date(sleep.endedAt!),
        dayStartHour,
        dayEndHour
      ),
    }));

  const dailyData: Map<
    string,
    {
      date: Date;
      totalSeconds: number;
      nightSeconds: number;
      napCount: number;
      napSeconds: number;
      countedNapSeconds: number;
    }
  > = new Map();
  for (const key of window.keys) {
    const [year, month, day] = key.split("-").map(Number);
    dailyData.set(key, {
      date: new Date(year, month - 1, day, 12, 0, 0),
      totalSeconds: 0,
      nightSeconds: 0,
      napCount: 0,
      napSeconds: 0,
      countedNapSeconds: 0,
    });
  }
  const buildDailyOverview = (): DailySleepOverviewRow[] =>
    [...window.keys].reverse().map((dateKey) => {
      const day = dailyData.get(dateKey)!;
      return {
        dateKey,
        date: day.date,
        napSeconds: day.napSeconds,
        nightSeconds: day.nightSeconds,
        napCount: day.napCount,
        totalSeconds: day.napSeconds + day.nightSeconds,
      };
    });

  if (recentSleeps.length === 0) {
    return {
      avgBedtime: null,
      avgWakeTime: null,
      avgTotalSleepSeconds: 0,
      avgNightSleepSeconds: 0,
      avgNapsPerDay: 0,
      avgNapTimeSeconds: 0,
      nappingDays: 0,
      napScheduleNappingDays: 0,
      napSchedule: [],
      avgNapDurationSeconds: 0,
      longestStretchSeconds: 0,
      nightWakingsPerNight: 0,
      bedtimeTrend: [],
      wakeTimeTrend: [],
      bedtimeStdDevMinutes: null,
      dailyOverview: buildDailyOverview(),
    };
  }

  const napSlotData = new Map<
    number,
    {
      totalDurationSeconds: number;
      startMinutes: number[];
      occurrenceCount: number;
    }
  >();
  const napCountByDate = new Map<string, number>();
  const napScheduleDays = new Set<string>();
  const napParts: {
    startedAt: string;
    endedAt: string;
    selectedSeconds: number;
    fullSeconds: number;
  }[] = [];

  for (const sleep of recentSleeps) {
    const startDate = new Date(sleep.startedAt);
    const savedType = sleep.type;
    const segments = splitSleepAtDayBoundary(sleep, dayStartHour, dayEndHour);
    let selectedSeconds = 0;
    for (const seg of segments) {
      const day = dailyData.get(seg.dateKey);
      if (!day) continue;

      day.totalSeconds += seg.seconds;
      selectedSeconds += seg.seconds;
    }

    const groupingStart = new Date(
      Math.max(startDate.getTime(), window.start.getTime())
    );
    const summaryDayKey =
      savedType === "nap"
        ? localDateKey(startDate)
        : sleepDayKey(groupingStart, dayStartHour);
    const summaryDay = dailyData.get(summaryDayKey);
    if (summaryDay) {
      if (savedType === "nap") {
        summaryDay.napSeconds += selectedSeconds;
      } else {
        summaryDay.nightSeconds += selectedSeconds;
      }
    }

    if (savedType === "nap") {
      napParts.push({
        startedAt: sleep.startedAt,
        endedAt: sleep.endedAt!,
        selectedSeconds,
        fullSeconds: segments.reduce(
          (total, segment) => total + segment.seconds,
          0
        ),
      });
    }
  }

  for (const nap of joinContinuedNaps(napParts, napContinuationMinutes)) {
    if (!nap.isCounted) continue;
    const dateKey = localDateKey(nap.startedAt);
    const day = dailyData.get(dateKey);
    if (!day) continue;

    day.napCount++;
    day.countedNapSeconds += nap.sleeps.reduce(
      (total, part) => total + part.selectedSeconds,
      0
    );

    const ordinal = (napCountByDate.get(dateKey) ?? 0) + 1;
    napCountByDate.set(dateKey, ordinal);
    napScheduleDays.add(dateKey);

    const slot = napSlotData.get(ordinal) ?? {
      totalDurationSeconds: 0,
      startMinutes: [],
      occurrenceCount: 0,
    };
    slot.totalDurationSeconds += nap.sleeps.reduce(
      (total, part) => total + part.fullSeconds,
      0
    );
    slot.startMinutes.push(
      nap.startedAt.getHours() * 60 + nap.startedAt.getMinutes()
    );
    slot.occurrenceCount++;
    napSlotData.set(ordinal, slot);
  }

  const nightlyData: Map<
    string,
    { nightDate: Date; starts: Date[]; ends: Date[] }
  > = new Map();

  const nightSleeps = recentSleeps.filter((s) => s.type === "night");
  for (const sleep of nightSleeps) {
    const startDate = new Date(sleep.startedAt);
    // Not clipped to the range: a night that began before it belongs to a night outside it.
    const nightKey = sleepDayKey(startDate, dayStartHour);
    if (!selectedKeys.has(nightKey)) continue;

    let entry = nightlyData.get(nightKey);
    if (!entry) {
      const [y, m, d] = nightKey.split("-").map(Number);
      const nd = new Date(y, m - 1, d, 12, 0, 0);
      entry = { nightDate: nd, starts: [], ends: [] };
      nightlyData.set(nightKey, entry);
    }
    entry.starts.push(startDate);
    if (sleep.endedAt) entry.ends.push(new Date(sleep.endedAt));
  }

  const daysWithData = Array.from(dailyData.values()).filter(
    (d) => d.totalSeconds > 0
  );
  const daysWithNaps = daysWithData.filter((d) => d.napSeconds > 0);
  const activeDays = Math.max(daysWithData.length, 1);

  const totalSleepSeconds = daysWithData.reduce(
    (sum, d) => sum + d.totalSeconds,
    0
  );
  const totalNightSeconds = daysWithData.reduce(
    (sum, d) => sum + d.nightSeconds,
    0
  );
  const totalNaps = daysWithData.reduce((sum, d) => sum + d.napCount, 0);
  const totalNapSeconds = daysWithData.reduce(
    (sum, d) => sum + d.napSeconds,
    0
  );
  const totalCountedNapSeconds = daysWithData.reduce(
    (sum, d) => sum + d.countedNapSeconds,
    0
  );
  const napSchedule: NapScheduleSlot[] = Array.from(napSlotData.entries())
    .filter(
      ([, slot]) =>
        slot.occurrenceCount >= 3 &&
        napScheduleDays.size > 0 &&
        slot.occurrenceCount / napScheduleDays.size >= 0.3
    )
    .map(([ordinal, slot]) => {
      const avgStartMinutes = circularTimeMean(slot.startMinutes);
      const avgStartTime = new Date(0);
      avgStartTime.setHours(
        Math.floor(avgStartMinutes / 60),
        avgStartMinutes % 60,
        0,
        0
      );
      return {
        ordinal,
        avgDurationSeconds: Math.round(
          slot.totalDurationSeconds / slot.occurrenceCount
        ),
        avgStartTime,
        occurrenceCount: slot.occurrenceCount,
      };
    })
    .sort((a, b) => a.ordinal - b.ordinal);

  let longestStretch = 0;
  for (const sleep of recentSleeps) {
    const duration = sleep.durationSeconds ?? 0;
    if (duration > longestStretch) longestStretch = duration;
  }

  const bedtimeMinutes: number[] = [];
  const wakeTimeMinutes: number[] = [];
  const bedtimeTrend: SleepSummary["bedtimeTrend"] = [];
  const wakeTimeTrend: SleepSummary["wakeTimeTrend"] = [];

  for (const [, night] of nightlyData) {
    if (night.starts.length > 0) {
      const earliest = night.starts.reduce((a, b) =>
        a.getTime() < b.getTime() ? a : b
      );
      const mins = earliest.getHours() * 60 + earliest.getMinutes();
      bedtimeMinutes.push(mins);
      bedtimeTrend.push({ date: night.nightDate, time: earliest });
    }

    if (night.ends.length > 0) {
      const latest = night.ends.reduce((a, b) =>
        a.getTime() > b.getTime() ? a : b
      );
      const mins = latest.getHours() * 60 + latest.getMinutes();
      wakeTimeMinutes.push(mins);
      wakeTimeTrend.push({ date: night.nightDate, time: latest });
    }
  }

  let avgBedtime: Date | null = null;
  if (bedtimeMinutes.length > 0) {
    const avgMins = circularTimeMean(bedtimeMinutes);
    avgBedtime = new Date(0);
    avgBedtime.setHours(Math.floor(avgMins / 60), avgMins % 60, 0, 0);
  }

  let avgWakeTime: Date | null = null;
  if (wakeTimeMinutes.length > 0) {
    const avgMins = circularTimeMean(wakeTimeMinutes);
    avgWakeTime = new Date(0);
    avgWakeTime.setHours(Math.floor(avgMins / 60), avgMins % 60, 0, 0);
  }

  const nightsWithSessions = Array.from(nightlyData.values());
  const totalNightSessions = nightsWithSessions.reduce(
    (sum, n) => sum + n.starts.length,
    0
  );
  const nightWakingsPerNight =
    nightsWithSessions.length > 0
      ? Math.max(
          0,
          totalNightSessions / nightsWithSessions.length - 1
        )
      : 0;

  return {
    avgBedtime,
    avgWakeTime,
    avgTotalSleepSeconds: Math.round(totalSleepSeconds / activeDays),
    avgNightSleepSeconds: Math.round(totalNightSeconds / activeDays),
    avgNapsPerDay: Math.round((totalNaps / activeDays) * 10) / 10,
    avgNapTimeSeconds:
      daysWithNaps.length > 0
        ? Math.round(totalNapSeconds / daysWithNaps.length)
        : 0,
    nappingDays: daysWithNaps.length,
    napScheduleNappingDays: napScheduleDays.size,
    napSchedule,
    avgNapDurationSeconds:
      totalNaps > 0 ? Math.round(totalCountedNapSeconds / totalNaps) : 0,
    longestStretchSeconds: longestStretch,
    nightWakingsPerNight: Math.round(nightWakingsPerNight * 10) / 10,
    bedtimeTrend: bedtimeTrend.sort(
      (a, b) => a.date.getTime() - b.date.getTime()
    ),
    wakeTimeTrend: wakeTimeTrend.sort(
      (a, b) => a.date.getTime() - b.date.getTime()
    ),
    bedtimeStdDevMinutes:
      bedtimeMinutes.length >= 2 ? bedtimeStdDev(bedtimeMinutes) : null,
    dailyOverview: buildDailyOverview(),
  };
}

export function buildDailySleepBars(
  sleeps: StoredSleepEntry[],
  days: number,
  now: Date = new Date(),
  dayStartHour: number = 6,
  dayEndHour: number = 19,
  _locale: string = "en"
): DailySleepBar[] {
  const window = getCompletedSleepDayWindow(days, now, dayStartHour);
  const recentSleeps = unionCompletedSleepIntervals(sleeps).filter((sleep) => {
    if (!sleep.endedAt) return false;
    const start = new Date(sleep.startedAt);
    const end = new Date(sleep.endedAt);
    return start < window.end && end > window.start;
  });

  const dailyMap = new Map<string, { nightSeconds: number; napSeconds: number }>();

  for (const key of window.keys) {
    dailyMap.set(key, { nightSeconds: 0, napSeconds: 0 });
  }

  for (const sleep of recentSleeps) {
    const segments = splitSleepAtDayBoundary(sleep, dayStartHour, dayEndHour);
    const type = resolveDisplayedSleepType(
      sleep,
      new Date(sleep.startedAt),
      new Date(sleep.endedAt!),
      dayStartHour,
      dayEndHour
    );
    for (const seg of segments) {
      const day = dailyMap.get(seg.dateKey);
      if (!day) continue;

      if (type === "night") {
        day.nightSeconds += seg.seconds;
      } else {
        day.napSeconds += seg.seconds;
      }
    }
  }

  const bars: DailySleepBar[] = [];
  for (const [key, data] of dailyMap) {
    const [, , dayStr] = key.split("-");
    bars.push({
      label: String(parseInt(dayStr, 10)),
      dateKey: key,
      nightHours: Math.round((data.nightSeconds / 3600) * 10) / 10,
      napHours: Math.round((data.napSeconds / 3600) * 10) / 10,
    });
  }

  return bars;
}

export function formatDateLabel(
  date: Date,
  _now: Date = new Date(),
  locale: string = "en"
): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: "long",
    month: "short",
    day: "numeric",
  };
  return date.toLocaleDateString(locale, options);
}

export function getHoursForAxis(dayStartHour: number = 6): number[] {
  const hours: number[] = [];
  for (let i = 0; i < HOURS_IN_DAY; i++) {
    hours.push((dayStartHour + i) % 24);
  }
  return hours;
}

export function getEvenHoursForAxis(dayStartHour: number = 6): number[] {
  const hours: number[] = [];
  for (let i = 0; i < HOURS_IN_DAY; i += 2) {
    hours.push((dayStartHour + i) % 24);
  }
  return hours;
}

export function getNowPosition(pxPerHour: number, now: Date = new Date(), dayStartHour: number = 6): number | null {
  const todayWindowStart = getDayWindowStart(now, dayStartHour);
  const todayWindowEnd = getDayWindowEnd(now, dayStartHour);

  if (now < todayWindowStart || now >= todayWindowEnd) return null;

  const offsetMs = now.getTime() - todayWindowStart.getTime();
  const totalMs = HOURS_IN_DAY * 60 * 60 * 1000;
  return (offsetMs / totalMs) * (HOURS_IN_DAY * pxPerHour);
}

export function getNowFraction(now: Date = new Date(), dayStartHour: number = 6): number | null {
  const todayWindowStart = getDayWindowStart(now, dayStartHour);
  const todayWindowEnd = getDayWindowEnd(now, dayStartHour);

  if (now < todayWindowStart || now >= todayWindowEnd) return null;

  const offsetMs = now.getTime() - todayWindowStart.getTime();
  const totalMs = HOURS_IN_DAY * 60 * 60 * 1000;
  return offsetMs / totalMs;
}

export function formatWeekRange(weekEndDate: Date, locale: string = "en"): string {
  const start = new Date(weekEndDate);
  start.setDate(start.getDate() - 6);

  const startStr = start.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
  });
  const endStr = weekEndDate.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
  });

  return `${startStr} – ${endStr}`;
}
