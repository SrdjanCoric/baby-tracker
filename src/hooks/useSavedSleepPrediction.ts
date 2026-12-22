import { useEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";
import { SleepPredictionSaver, predictionToSave } from "@/services/saved-sleep-prediction";
import type { StoredSleepEntry } from "@/services/sleep-storage";
import type { SleepPredictionPresentation } from "@/utils/sleep-prediction-presentation";

/** Keeps the server's copy of the prediction card up to date for nap and bedtime reminders. */
export function useSavedSleepPrediction({ presentation, userId, babyId, sleeps, isReady }: {
  presentation: SleepPredictionPresentation;
  /** Null without an account or household: nobody to remind. */
  userId: string | null;
  babyId: string | null;
  sleeps: readonly StoredSleepEntry[];
  /** False while this baby's sleep data is still loading. */
  isReady: boolean;
}): void {
  const saverRef = useRef<SleepPredictionSaver | null>(null);

  useEffect(() => {
    if (!userId) return;
    const saver = new SleepPredictionSaver();
    saverRef.current = saver;
    // Leaving the app: save before iOS suspends it. Returning: retry, or confirm an old prediction.
    const subscription = AppState.addEventListener("change", () => saver.flush());
    return () => {
      subscription.remove();
      saver.stop();
      saverRef.current = null;
    };
  }, [userId]);

  const value = useMemo(
    () => isReady && userId && babyId ? predictionToSave({ presentation, userId, babyId, sleeps }) : null,
    [babyId, isReady, presentation, sleeps, userId]
  );

  useEffect(() => {
    if (value) saverRef.current?.update(value);
  }, [value]);
}
