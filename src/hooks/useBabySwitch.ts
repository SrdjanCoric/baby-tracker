import { useCallback, useLayoutEffect, useRef, useState } from "react";

export interface BabySwitch {
  /**
   * True only during the render where a switch is seen but `onSwitch` has
   * not run yet; the provider hides the previous baby's timer for it.
   */
  isSwitchPending: boolean;
  /**
   * Whether `babyId` is still the baby this provider shows. Async timer work
   * (a start waiting for its lock, a stop still saving, a restore still
   * loading) checks this before it changes what the screen shows, so work for
   * a baby the user switched away from never lands on another baby.
   */
  isBabySelected: (babyId: string) => boolean;
}

/**
 * Tells a timer provider when the selected baby changes from one baby to a
 * different baby.
 *
 * A provider holds one running timer in memory. That timer belongs to the
 * baby that was selected when it was started or restored. When the user
 * switches to another baby, the provider must forget that timer (it stays in
 * storage and on the server) and then restore the new baby's own timer.
 *
 * Only a real switch counts. First load, a moment with no baby selected, and
 * a baby id that changes together with the signed-in user (a guest's baby
 * moving into an account) never do. A household with one baby therefore never
 * reaches `onSwitch`, and `isBabySelected` is always true for its baby.
 *
 * `onSwitch` runs in a layout effect, before the screen is painted and before
 * any other effect of the provider sees the new baby.
 */
export function useBabySwitch(
  babyId: string | null | undefined,
  userScope: string | null | undefined,
  onSwitch: () => void
): BabySwitch {
  const [shown, setShown] = useState<{ babyId: string | null; userScope: string | null }>(
    { babyId: babyId ?? null, userScope: userScope ?? null }
  );
  const timerBabyIdRef = useRef<string | null>(babyId ?? null);
  // The signed-in user the shown baby was bound under. A baby id change only
  // counts as a switch when the user is the same as when the previous baby
  // was bound, so a guest's baby moving into an account (new user, new id)
  // never does, whether both change in one render or one after the other.
  const timerUserScopeRef = useRef<string | null>(userScope ?? null);

  useLayoutEffect(() => {
    const scope = userScope ?? null;
    if (!babyId) return;
    const previousBabyId = timerBabyIdRef.current;
    const previousScope = timerUserScopeRef.current;
    if (previousBabyId === babyId && previousScope === scope) return;
    timerBabyIdRef.current = babyId;
    timerUserScopeRef.current = scope;
    setShown({ babyId, userScope: scope });
    if (previousBabyId && previousBabyId !== babyId && previousScope === scope) {
      onSwitch();
    }
  }, [babyId, userScope, onSwitch]);

  const isBabySelected = useCallback(
    (candidateBabyId: string) => timerBabyIdRef.current === candidateBabyId,
    []
  );

  return {
    isSwitchPending: Boolean(
      babyId &&
        shown.babyId &&
        shown.babyId !== babyId &&
        shown.userScope === (userScope ?? null)
    ),
    isBabySelected,
  };
}
