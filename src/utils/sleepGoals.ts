import type { WakeWindowConfig, NapSlotWindow } from "@/types/wake-windows";

export interface SleepAgeGroup {
  label: string;
  labelKey: string;
  minAgeMonths: number;
  totalSleepHoursMin: number;
  totalSleepHoursMax: number;
  targetMinutes: number;
  napsMin: number;
  napsMax: number;
  wakeWindowMinMinutes: number;
  wakeWindowMaxMinutes: number;
}

export type GoalSource = "age_based" | "custom";

export interface SleepGoalInfo {
  targetMinutes: number;
  minHours: number;
  maxHours: number;
  source: GoalSource;
  ageGroup: SleepAgeGroup | null;
}

export interface WakeWindowInfo {
  minMinutes: number;
  maxMinutes: number;
  targetMinutes: number;
}

export interface NapsInfo {
  minNaps: number;
  maxNaps: number;
}

export interface SleepGoalRange {
  minHours: number;
  maxHours: number;
  targetMinutes: number;
}

export interface SleepMilestoneCrossing {
  previousGroup: SleepAgeGroup;
  newGroup: SleepAgeGroup;
  shouldSuggestGoalUpdate: boolean;
}

export const SLEEP_AGE_GROUPS: SleepAgeGroup[] = [
  {
    label: "0-3 months",
    labelKey: "ageGroups.sleep.0-3months",
    minAgeMonths: 0,
    totalSleepHoursMin: 14,
    totalSleepHoursMax: 17,
    targetMinutes: 15 * 60,
    napsMin: 4,
    napsMax: 5,
    wakeWindowMinMinutes: 30,
    wakeWindowMaxMinutes: 90,
  },
  {
    label: "3-5 months",
    labelKey: "ageGroups.sleep.3-5months",
    minAgeMonths: 3,
    totalSleepHoursMin: 12,
    totalSleepHoursMax: 16,
    targetMinutes: 14 * 60,
    napsMin: 3,
    napsMax: 4,
    wakeWindowMinMinutes: 60,
    wakeWindowMaxMinutes: 120,
  },
  {
    label: "6-8 months",
    labelKey: "ageGroups.sleep.6-8months",
    minAgeMonths: 6,
    totalSleepHoursMin: 12,
    totalSleepHoursMax: 16,
    targetMinutes: 13.5 * 60,
    napsMin: 2,
    napsMax: 3,
    wakeWindowMinMinutes: 120,
    wakeWindowMaxMinutes: 180,
  },
  {
    label: "9-12 months",
    labelKey: "ageGroups.sleep.9-12months",
    minAgeMonths: 9,
    totalSleepHoursMin: 12,
    totalSleepHoursMax: 16,
    targetMinutes: 13 * 60,
    napsMin: 2,
    napsMax: 2,
    wakeWindowMinMinutes: 150,
    wakeWindowMaxMinutes: 210,
  },
  {
    label: "13-18 months",
    labelKey: "ageGroups.sleep.13-18months",
    minAgeMonths: 13,
    totalSleepHoursMin: 11,
    totalSleepHoursMax: 14,
    targetMinutes: 12.5 * 60,
    napsMin: 1,
    napsMax: 2,
    wakeWindowMinMinutes: 180,
    wakeWindowMaxMinutes: 240,
  },
  {
    label: "19+ months",
    labelKey: "ageGroups.sleep.19+months",
    minAgeMonths: 19,
    totalSleepHoursMin: 11,
    totalSleepHoursMax: 14,
    targetMinutes: 11.5 * 60,
    napsMin: 0,
    napsMax: 1,
    wakeWindowMinMinutes: 240,
    wakeWindowMaxMinutes: 360,
  },
];

/**
 * Whole calendar days from the birth date to today on this phone.
 *
 * The phone that added the baby keeps a time of day with the birth date, while every other
 * phone gets only the UTC date the server stored. Counting from that date alone makes all
 * phones of a family reach an age at the same moment.
 */
function getAgeInCalendarDays(birthDate: string): number {
  const birth = new Date(birthDate);
  const today = new Date();
  const birthDay = Date.UTC(birth.getUTCFullYear(), birth.getUTCMonth(), birth.getUTCDate());
  const currentDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((currentDay - birthDay) / (1000 * 60 * 60 * 24));
}

export function isUnderTwoMonths(birthDate: string | undefined): boolean {
  if (!birthDate) return false;
  return getAgeInCalendarDays(birthDate) < 61;
}

export function isUnderThreeMonths(birthDate: string | undefined): boolean {
  if (!birthDate) return false;
  return getAgeInCalendarDays(birthDate) < 84;
}

/** The last group whose starting age, in calendar months, the baby has reached. */
function findAgeGroup<T extends { minAgeMonths: number }>(
  groups: readonly T[],
  birthDate: Date,
  now: Date
): T | null {
  const birthDay = new Date(birthDate);
  const referenceDay = new Date(now);
  birthDay.setHours(0, 0, 0, 0);
  referenceDay.setHours(0, 0, 0, 0);

  if (referenceDay < birthDay) return null;

  for (let index = groups.length - 1; index >= 0; index--) {
    const group = groups[index];
    const boundary = new Date(birthDay);
    const birthDayOfMonth = boundary.getDate();
    boundary.setDate(1);
    boundary.setMonth(boundary.getMonth() + group.minAgeMonths);
    const lastDayOfBoundaryMonth = new Date(
      boundary.getFullYear(),
      boundary.getMonth() + 1,
      0
    ).getDate();
    boundary.setDate(Math.min(birthDayOfMonth, lastDayOfBoundaryMonth));

    if (referenceDay >= boundary) {
      return group;
    }
  }

  return groups[groups.length - 1];
}

export function getSleepAgeGroupForBaby(
  birthDate: Date,
  now: Date = new Date()
): SleepAgeGroup | null {
  return findAgeGroup(SLEEP_AGE_GROUPS, birthDate, now);
}

export function getDefaultSleepGoalForAge(
  birthDate: Date,
  now: Date = new Date()
): SleepGoalRange {
  const ageGroup = getSleepAgeGroupForBaby(birthDate, now);

  if (!ageGroup) {
    return {
      minHours: 12,
      maxHours: 16,
      targetMinutes: 14 * 60,
    };
  }

  return {
    minHours: ageGroup.totalSleepHoursMin,
    maxHours: ageGroup.totalSleepHoursMax,
    targetMinutes: ageGroup.targetMinutes,
  };
}

export function getWakeWindowForAge(birthDate: Date, now: Date = new Date()): WakeWindowInfo {
  const ageGroup = getSleepAgeGroupForBaby(birthDate, now);

  if (!ageGroup) {
    return {
      minMinutes: 120,
      maxMinutes: 180,
      targetMinutes: 150,
    };
  }

  const midpoint = (ageGroup.wakeWindowMinMinutes + ageGroup.wakeWindowMaxMinutes) / 2;

  return {
    minMinutes: ageGroup.wakeWindowMinMinutes,
    maxMinutes: ageGroup.wakeWindowMaxMinutes,
    targetMinutes: midpoint,
  };
}

export function getNapsForAge(birthDate: Date, now: Date = new Date()): NapsInfo {
  const ageGroup = getSleepAgeGroupForBaby(birthDate, now);

  if (!ageGroup) {
    return {
      minNaps: 2,
      maxNaps: 3,
    };
  }

  return {
    minNaps: ageGroup.napsMin,
    maxNaps: ageGroup.napsMax,
  };
}

export function checkSleepMilestoneCrossing(
  birthDate: Date,
  lastCheckedDate: Date,
  now: Date = new Date()
): SleepMilestoneCrossing | null {
  const previousGroup = getSleepAgeGroupForBaby(birthDate, lastCheckedDate);
  const currentGroup = getSleepAgeGroupForBaby(birthDate, now);

  if (!previousGroup || !currentGroup) return null;

  if (previousGroup.label !== currentGroup.label) {
    return {
      previousGroup,
      newGroup: currentGroup,
      shouldSuggestGoalUpdate: previousGroup.targetMinutes !== currentGroup.targetMinutes,
    };
  }

  return null;
}

export function getSleepGoalInfo(
  birthDate: Date | undefined,
  customGoalMinutes: number | null,
  now: Date = new Date()
): SleepGoalInfo {
  if (customGoalMinutes !== null && customGoalMinutes > 0) {
    const ageGroup = birthDate ? getSleepAgeGroupForBaby(birthDate, now) : null;
    return {
      targetMinutes: customGoalMinutes,
      minHours: ageGroup?.totalSleepHoursMin ?? 12,
      maxHours: ageGroup?.totalSleepHoursMax ?? 16,
      source: "custom",
      ageGroup,
    };
  }

  if (!birthDate) {
    return {
      targetMinutes: 14 * 60,
      minHours: 12,
      maxHours: 16,
      source: "age_based",
      ageGroup: null,
    };
  }

  const ageGroup = getSleepAgeGroupForBaby(birthDate, now);
  const goalRange = getDefaultSleepGoalForAge(birthDate, now);

  return {
    targetMinutes: goalRange.targetMinutes,
    minHours: goalRange.minHours,
    maxHours: goalRange.maxHours,
    source: "age_based",
    ageGroup,
  };
}

export function formatSleepHoursRange(minHours: number, maxHours: number): string {
  return minHours === maxHours ? `${minHours}` : `${minHours}–${maxHours}`;
}

export interface WakeWindowProgression {
  napCount: number;
  windows: number[];
}

export const WAKE_WINDOW_PROGRESSIONS: Record<string, WakeWindowProgression> = {
  "0-3 months": { napCount: 5, windows: [30, 36, 42, 48, 54, 60] },
  "3-5 months": { napCount: 4, windows: [60, 75, 90, 105, 120] },
  "6-8 months": { napCount: 3, windows: [120, 140, 160, 180] },
  "9-12 months": { napCount: 2, windows: [150, 180, 210] },
  "13-18 months": { napCount: 2, windows: [180, 210, 240] },
  "19+ months": { napCount: 1, windows: [240, 360] },
};

interface StarterWakeWindows extends WakeWindowProgression {
  minAgeMonths: number;
}

/**
 * Typical nap counts and awake minutes in families' own logs, used by predictions until the
 * baby has enough days of its own. The last window is the one before bedtime. From 13 months
 * on the numbers rest on few babies.
 */
const STARTER_WAKE_WINDOWS: readonly StarterWakeWindows[] = [
  { minAgeMonths: 0, napCount: 5, windows: [80, 85, 90, 90, 90, 105] },
  { minAgeMonths: 3, napCount: 4, windows: [90, 100, 100, 100, 125] },
  { minAgeMonths: 4, napCount: 4, windows: [105, 115, 120, 115, 145] },
  { minAgeMonths: 6, napCount: 3, windows: [130, 155, 155, 180] },
  { minAgeMonths: 9, napCount: 2, windows: [175, 195, 240] },
  { minAgeMonths: 13, napCount: 2, windows: [230, 220, 270] },
  { minAgeMonths: 15, napCount: 1, windows: [290, 330] },
  { minAgeMonths: 19, napCount: 1, windows: [300, 370] },
];

export function getStarterWakeWindows(
  birthDate: Date,
  now: Date = new Date()
): WakeWindowProgression | null {
  return findAgeGroup(STARTER_WAKE_WINDOWS, birthDate, now);
}

function generateProgressiveSlots(napCount: number, minMinutes: number, maxMinutes: number): NapSlotWindow[] {
  const slotCount = napCount + 1;
  const slots: NapSlotWindow[] = [];

  for (let i = 0; i < slotCount; i++) {
    const t = slotCount === 1 ? 0 : i / (slotCount - 1);
    const duration = Math.round(minMinutes + t * (maxMinutes - minMinutes));
    const isLast = i === slotCount - 1;
    slots.push({
      slotIndex: i,
      label: isLast ? "bedtime" : `nap${i + 1}`,
      durationMinutes: duration,
    });
  }

  return slots;
}

export function getDefaultWakeWindowConfig(
  birthDate: Date,
  now: Date = new Date()
): WakeWindowConfig {
  const ageGroup = getSleepAgeGroupForBaby(birthDate, now);

  if (!ageGroup) {
    return {
      enabled: false,
      napCount: 2,
      slots: generateProgressiveSlots(2, 120, 180),
      source: "age_based",
      dayStartHour: 6,
      dayEndHour: 19,
      dayBoundariesConfigured: false,
      napContinuationMinutes: 25,
    };
  }

  const progression = WAKE_WINDOW_PROGRESSIONS[ageGroup.label];

  if (progression) {
    const slots: NapSlotWindow[] = progression.windows.map((duration, i) => ({
      slotIndex: i,
      label: i === progression.windows.length - 1 ? "bedtime" : `nap${i + 1}`,
      durationMinutes: duration,
    }));

    return {
      enabled: false,
      napCount: progression.napCount,
      slots,
      source: "age_based",
      dayStartHour: 6,
      dayEndHour: 19,
      dayBoundariesConfigured: false,
      napContinuationMinutes: 25,
    };
  }

  return {
    enabled: false,
    napCount: ageGroup.napsMax,
    slots: generateProgressiveSlots(
      ageGroup.napsMax,
      ageGroup.wakeWindowMinMinutes,
      ageGroup.wakeWindowMaxMinutes
    ),
    source: "age_based",
    dayStartHour: 6,
    dayEndHour: 19,
    dayBoundariesConfigured: false,
    napContinuationMinutes: 25,
  };
}

export function generateSlotsForNapCount(
  napCount: number,
  birthDate: Date,
  now: Date = new Date()
): NapSlotWindow[] {
  const ageGroup = getSleepAgeGroupForBaby(birthDate, now);
  const minMinutes = ageGroup?.wakeWindowMinMinutes ?? 120;
  const maxMinutes = ageGroup?.wakeWindowMaxMinutes ?? 180;
  return generateProgressiveSlots(napCount, minMinutes, maxMinutes);
}

export function getPresetPillsForAge(
  birthDate: Date,
  now: Date = new Date()
): number[] {
  const ageGroup = getSleepAgeGroupForBaby(birthDate, now);
  if (!ageGroup) return [60, 90, 120, 150, 180];

  const min = ageGroup.wakeWindowMinMinutes;
  const max = ageGroup.wakeWindowMaxMinutes;
  const range = max - min;

  if (range <= 30) {
    return [min, Math.round((min + max) / 2), max];
  }

  const step = Math.round(range / 4);
  const presets: number[] = [];
  for (let v = min; v <= max; v += step) {
    presets.push(v);
  }
  if (presets[presets.length - 1] !== max) {
    presets.push(max);
  }

  return presets;
}
