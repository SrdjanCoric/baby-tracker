import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/auth-context";
import { BabyStorageService } from "@/services/baby-storage";
import { SleepStorageService } from "@/services/sleep-storage";
import { isUnderTwoMonths } from "@/utils/sleepGoals";

/**
 * Whether the prediction card may hold its place while the selected baby loads. False until
 * this phone's saved data has been read, and when that baby's card is one the parent hid.
 */
export function usePredictionCardPlaceholder(): boolean {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const householdId = user?.householdId ?? null;
  const [canShow, setCanShow] = useState(false);

  useEffect(() => {
    let isCurrent = true;

    const readSavedChoice = async () => {
      const baby = await BabyStorageService.getSelectedBaby(
        BabyStorageService.scopeForUser(userId, householdId)
      );
      const isHidden =
        baby !== null &&
        isUnderTwoMonths(baby.birthDate) &&
        (await SleepStorageService.getPredictionBannerDismissed(baby.id));
      if (isCurrent) setCanShow(!isHidden);
    };

    readSavedChoice().catch(() => {
      if (isCurrent) setCanShow(true);
    });

    return () => {
      isCurrent = false;
    };
  }, [householdId, userId]);

  return canShow;
}
