import { describe, expect, it } from "vitest";
import { keepShownOrder, recentSolidFoods } from "./recent-foods";

function solid(foodType: string, hour: number) {
  return { type: "solid", foodType, startedAt: new Date(2026, 10, 26, hour).toISOString() };
}

describe("recentSolidFoods", () => {
  it("lists up to six different solid foods, newest first", () => {
    const feedings = [
      solid("kiwi", 1), solid("plum", 2), solid("oats", 3), solid("rice", 4),
      solid("beans", 5), solid("melon", 6), solid("pear", 7), solid("plum", 8),
      { type: "bottle", startedAt: new Date(2026, 10, 26, 9).toISOString() },
    ];

    expect(recentSolidFoods(feedings)).toEqual(["plum", "pear", "melon", "beans", "rice", "oats"]);
  });

  it("ignores solid feedings without a food name", () => {
    expect(recentSolidFoods([{ type: "solid", startedAt: new Date().toISOString() }])).toEqual([]);
  });
});

describe("keepShownOrder", () => {
  it("keeps the shown order when only the order changed", () => {
    // Saving "kiwi" again moves it to the front of the computed list. Moving a chip
    // while the screen closes crashed Android, so the shown order stays.
    const shown = ["melon", "beans", "rice", "oats", "plum", "kiwi"];
    const next = ["kiwi", "melon", "beans", "rice", "oats", "plum"];

    expect(keepShownOrder(shown, next)).toBe(shown);
  });

  it("takes the new list when a food was added or dropped", () => {
    const shown = ["melon", "beans"];
    const next = ["kiwi", "melon", "beans"];

    expect(keepShownOrder(shown, next)).toBe(next);
  });

  it("takes the first list once the feedings have loaded", () => {
    const next = ["kiwi", "melon"];

    expect(keepShownOrder([], next)).toBe(next);
  });
});
