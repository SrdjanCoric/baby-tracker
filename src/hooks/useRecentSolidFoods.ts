import { useMemo, useRef } from "react";
import { keepShownOrder, recentSolidFoods, type FeedingLike } from "@/utils/recent-foods";

/** Recent solid foods for chip suggestions, in an order that holds while the screen is open. */
export function useRecentSolidFoods(feedings: readonly FeedingLike[]): readonly string[] {
  const shownRef = useRef<readonly string[]>([]);
  return useMemo(() => {
    const shown = keepShownOrder(shownRef.current, recentSolidFoods(feedings));
    shownRef.current = shown;
    return shown;
  }, [feedings]);
}
