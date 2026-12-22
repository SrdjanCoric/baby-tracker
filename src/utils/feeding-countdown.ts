/** How long after the last feed the home screen keeps saying a feed is due. */
const DUE_SHOWN_FOR_MS = 24 * 60 * 60 * 1000;

export type FeedingCountdown =
  | { status: "upcoming"; remainingMinutes: number }
  | { status: "due" };

interface FeedingReminderSetting {
  enabled: boolean;
  intervalHours: number;
}

/**
 * Time left until the next feed, counted from the start of the last feed with the
 * feeding reminder interval, the same moment the reminder is due. Null while
 * feeding reminders are off, so parents who never turned them on see nothing new.
 */
export function getFeedingCountdown(
  lastFeedingStartedAt: string | Date | null | undefined,
  reminder: FeedingReminderSetting,
  now: number
): FeedingCountdown | null {
  if (!reminder.enabled || !lastFeedingStartedAt) return null;
  if (!Number.isFinite(reminder.intervalHours) || reminder.intervalHours <= 0) return null;

  const startedAt = new Date(lastFeedingStartedAt).getTime();
  if (!Number.isFinite(startedAt)) return null;

  const elapsedMs = Math.max(0, now - startedAt);
  if (elapsedMs > DUE_SHOWN_FOR_MS) return null;

  const remainingMinutes = Math.floor((reminder.intervalHours * 60 * 60 * 1000 - elapsedMs) / 60_000);
  if (remainingMinutes <= 0) return { status: "due" };
  return { status: "upcoming", remainingMinutes };
}
