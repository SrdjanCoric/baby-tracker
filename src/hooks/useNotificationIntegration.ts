import { useCallback, useEffect, useRef } from "react";
import { useNotifications } from "@/contexts/notification-context";
import { useBaby } from "@/contexts/baby-context";

export function useNotificationIntegration() {
  const {
    settings,
    isLoading,
    scheduleFeedingReminder,
    cancelFeedingReminder,
    syncFeedingPreferenceForBaby,
    isUserAuthenticated,
  } = useNotifications();
  const { selectedBaby, babies } = useBaby();

  const prevSettingsRef = useRef(settings.feedingReminders);
  const hasSyncedRef = useRef(false);

  useEffect(() => {
    // Until the stored settings load, `settings` holds the defaults, not this phone's choice.
    if (isLoading || !selectedBaby || !isUserAuthenticated()) return;

    const prev = prevSettingsRef.current;
    const curr = settings.feedingReminders;
    const settingsChanged =
      prev.enabled !== curr.enabled || prev.intervalHours !== curr.intervalHours;
    prevSettingsRef.current = curr;

    if (!settingsChanged && hasSyncedRef.current) return;
    // Every baby, not only the selected one: a server value left over from before can only be repaired here.
    for (const baby of babies) void syncFeedingPreferenceForBaby(baby.id);
    hasSyncedRef.current = true;
  }, [isLoading, settings.feedingReminders, selectedBaby, babies, isUserAuthenticated, syncFeedingPreferenceForBaby]);

  const scheduleReminderAfterFeeding = useCallback(async (feedingTime: Date) => {
    if (!settings.feedingReminders.enabled || !selectedBaby) return;

    if (isUserAuthenticated()) return;

    await scheduleFeedingReminder(selectedBaby.id, feedingTime, selectedBaby.name);
  }, [settings.feedingReminders.enabled, selectedBaby, scheduleFeedingReminder, isUserAuthenticated]);

  const cancelReminder = useCallback(async () => {
    if (!selectedBaby) return;
    await cancelFeedingReminder(selectedBaby.id);
  }, [selectedBaby, cancelFeedingReminder]);

  return {
    scheduleReminderAfterFeeding,
    cancelReminder,
    feedingRemindersEnabled: settings.feedingReminders.enabled,
  };
}
