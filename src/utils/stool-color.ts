import type { DiaperType, StoolColor } from "@/constants/activities";

/** The colour to show or count. Older versions could leave one behind on a wet or dry diaper. */
export function visibleStoolColor(diaper: {
  type: DiaperType;
  stoolColor?: StoolColor | null;
}): StoolColor | undefined {
  const hasStool = diaper.type === "dirty" || diaper.type === "mixed";
  return (hasStool && diaper.stoolColor) || undefined;
}
