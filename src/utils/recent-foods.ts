const MAX_RECENT_FOODS = 6;

export interface FeedingLike {
  type: string;
  foodType?: string | null;
  startedAt: string | Date;
}

/** Up to six different solid foods, most recently given first. */
export function recentSolidFoods(feedings: readonly FeedingLike[]): string[] {
  const solids = feedings
    .filter((feeding) => feeding.type === "solid" && feeding.foodType)
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

  const foods: string[] = [];
  for (const feeding of solids) {
    if (feeding.foodType && !foods.includes(feeding.foodType)) foods.push(feeding.foodType);
    if (foods.length >= MAX_RECENT_FOODS) break;
  }
  return foods;
}

/**
 * Keep the chips in the order already on screen when only their order changed.
 * Saving a food moves it to the front of the recent list while its screen closes;
 * on Android that move crashed with "The specified child already has a parent".
 * A food that was added or dropped still updates the list.
 */
export function keepShownOrder(shown: readonly string[], next: string[]): readonly string[] {
  if (shown.length !== next.length) return next;
  const shownFoods = new Set(shown);
  return next.every((food) => shownFoods.has(food)) ? shown : next;
}
