import { describe, expect, it } from "vitest";
import { fitStorableValues } from "./storable-values";

describe("fitStorableValues", () => {
  it("clears a pumping amount the server column cannot hold", () => {
    const result = fitStorableValues("pumping_sessions", {
      id: "p1",
      amount_ml: 14786.76,
      duration_seconds: 900,
    });

    expect(result.record).toEqual({ id: "p1", amount_ml: null, duration_seconds: 900 });
    expect(result.cleared).toEqual(["amount_ml"]);
    expect(result.trimmed).toEqual([]);
  });

  it.each([
    ["the largest storable amount", 9999.99],
    ["a value that rounds down to the largest storable amount", 9999.994],
    ["an ordinary amount", 120],
  ])("keeps %s", (_description, amount) => {
    const result = fitStorableValues("feedings", { amount_ml: amount });

    expect(result.record).toEqual({ amount_ml: amount });
    expect(result.cleared).toEqual([]);
  });

  it.each([
    ["a value that rounds up past the column limit", 9999.995],
    ["a large negative value", -10000],
    ["infinity", Number.POSITIVE_INFINITY],
    ["not a number", Number.NaN],
  ])("clears %s", (_description, amount) => {
    const result = fitStorableValues("feedings", { amount_ml: amount });

    expect(result.record).toEqual({ amount_ml: null });
    expect(result.cleared).toEqual(["amount_ml"]);
  });

  it("checks each growth measurement against its own column size", () => {
    const result = fitStorableValues("growth_measurements", {
      weight_kg: 99.999,
      height_cm: 1000,
      head_cm: 45.5,
    });

    expect(result.record).toEqual({ weight_kg: 99.999, height_cm: null, head_cm: 45.5 });
    expect(result.cleared).toEqual(["height_cm"]);
  });

  it("shortens a solid food list longer than the server column to its first 100 characters", () => {
    const foods = "banana, avocado, sweet potato, carrot, apple, pear, oatmeal, yogurt, broccoli, peas, rice";
    const longFoods = `${foods}, ${foods}`;

    const result = fitStorableValues("feedings", { id: "f1", food_type: longFoods });

    expect(result.record).toEqual({ id: "f1", food_type: longFoods.slice(0, 100) });
    expect(result.trimmed).toEqual(["food_type"]);
    expect(result.cleared).toEqual([]);
  });

  it("counts an emoji as one character, as the server does", () => {
    const name = "🍌".repeat(101);

    const result = fitStorableValues("feedings", { food_type: name });

    expect(Array.from(result.record.food_type as string)).toHaveLength(100);
    expect(result.record.food_type).toBe("🍌".repeat(100));
  });

  it("keeps a food name of exactly 100 characters", () => {
    const record = { food_type: "a".repeat(100) };

    const result = fitStorableValues("feedings", record);

    expect(result.record).toBe(record);
    expect(result.trimmed).toEqual([]);
  });

  it("shortens a baby name longer than the server column", () => {
    const result = fitStorableValues("babies", { name: "b".repeat(120) });

    expect(result.record).toEqual({ name: "b".repeat(100) });
    expect(result.trimmed).toEqual(["name"]);
  });

  it("leaves missing, empty and unlimited fields alone", () => {
    const record = { amount_ml: null, food_type: null, notes: "n".repeat(500) };

    const result = fitStorableValues("feedings", record);

    expect(result.record).toBe(record);
    expect(result.cleared).toEqual([]);
    expect(result.trimmed).toEqual([]);
  });

  it("leaves tables without limited columns alone", () => {
    const record = { duration_seconds: 99999999 };

    const result = fitStorableValues("sleep_sessions", record);

    expect(result.record).toBe(record);
    expect(result.cleared).toEqual([]);
    expect(result.trimmed).toEqual([]);
  });
});
