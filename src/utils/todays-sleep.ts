import type { StoredSleepEntry } from "@/services/sleep-storage";
import type { WakeWindowConfig } from "@/types/wake-windows";
import { buildOngoingSleepEntry, type OngoingSleepTimer } from "@/utils/ongoing-sleep";
import { calculateSleepDaySeconds, getSleepDate } from "@/utils/sleep-patterns";

/**
 * "Today's sleep" for Home and the widget, in whole minutes: the time asleep in the
 * current sleep day, with a running timer counted up to now or up to its pause.
 * The Statistics Day view uses the same calculateSleepDaySeconds.
 */
export function calculateTodaysSleepMinutes({
  sleeps,
  timer,
  babyId,
  wakeWindowConfig,
  now,
}: {
  sleeps: readonly StoredSleepEntry[];
  /** The selected baby's own running timer, if any. */
  timer: OngoingSleepTimer | null | undefined;
  babyId: string | undefined;
  wakeWindowConfig: Pick<WakeWindowConfig, "dayStartHour" | "dayEndHour"> | null | undefined;
  now: Date;
}): number {
  const dayStartHour = wakeWindowConfig?.dayStartHour ?? 6;
  const ongoing = buildOngoingSleepEntry({
    timer,
    babyId,
    isCurrentBaby: true,
    now,
    dayStartHour,
    dayEndHour: wakeWindowConfig?.dayEndHour ?? 19,
  });
  const seconds = calculateSleepDaySeconds(
    ongoing ? [...sleeps, ongoing] : sleeps,
    getSleepDate(now, dayStartHour),
    dayStartHour,
    now
  );
  return Math.floor(seconds / 60);
}
