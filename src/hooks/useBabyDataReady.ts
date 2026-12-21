import { useEffect, useState } from "react";
import { useAuth, useBaby, useDiaper, useFeeding, useGrowth, useHealth, usePumping, useSleep, useTummyTime } from "@/contexts";
import type { BabyProviderBinding } from "@/hooks/useBabyProviderBinding";

// A switch waits at most this long for the new baby's data before the screen shows anyway,
// so one slow or failed load can never hide Home.
export const BABY_SWITCH_LOADING_LIMIT_MS = 8000;

function isBoundTo(binding: BabyProviderBinding | undefined, babyId: string): boolean {
  return binding?.babyId === babyId && binding.status !== "loading";
}

/**
 * True once every activity provider has finished loading the selected baby's own data.
 * Right after a baby switch the providers still hold the previous baby's data for a moment;
 * this stays false until each one has loaded the new baby.
 */
export function useBabyDataReady(): boolean {
  const { selectedBaby } = useBaby();
  const { babyBinding: feedingBinding } = useFeeding();
  const { babyBinding: sleepBinding } = useSleep();
  const { babyBinding: diaperBinding } = useDiaper();
  const { babyBinding: pumpingBinding } = usePumping();
  const { babyBinding: tummyTimeBinding } = useTummyTime();
  const { isLoading: growthLoading } = useGrowth();
  const { isLoading: healthLoading } = useHealth();

  const babyId = selectedBaby?.id;
  if (!babyId) return false;
  return (
    [feedingBinding, sleepBinding, diaperBinding, pumpingBinding, tummyTimeBinding].every((binding) =>
      isBoundTo(binding, babyId)
    ) &&
    !growthLoading &&
    !healthLoading
  );
}

/**
 * True while the user has switched from one baby to another and the new baby's data is
 * still loading. Only a switch between two babies of the same signed-in user (or guest)
 * counts: the first load, a sign-in, a guest sign-up or a new baby after the only one was
 * removed never show it, so households with one baby never see it.
 */
export function useIsSwitchingBaby(): boolean {
  const { selectedBaby } = useBaby();
  const { user } = useAuth();
  const isReady = useBabyDataReady();
  const babyId = selectedBaby?.id ?? null;
  const userScope = user ? `${user.id}:${user.householdId ?? "no-household"}` : "guest";

  const [shownBaby, setShownBaby] = useState({ babyId, userScope });
  const [pendingBabyId, setPendingBabyId] = useState<string | null>(null);
  if (shownBaby.babyId !== babyId || shownBaby.userScope !== userScope) {
    const isSwitch = Boolean(shownBaby.babyId && babyId && shownBaby.userScope === userScope);
    setShownBaby({ babyId, userScope });
    setPendingBabyId(isSwitch ? babyId : null);
  }

  const isSwitching = Boolean(babyId && pendingBabyId === babyId && !isReady);

  useEffect(() => {
    if (pendingBabyId && pendingBabyId === babyId && isReady) setPendingBabyId(null);
  }, [babyId, isReady, pendingBabyId]);

  useEffect(() => {
    if (!isSwitching) return;
    const timeout = setTimeout(() => setPendingBabyId(null), BABY_SWITCH_LOADING_LIMIT_MS);
    return () => clearTimeout(timeout);
  }, [babyId, isSwitching]);

  return isSwitching;
}
