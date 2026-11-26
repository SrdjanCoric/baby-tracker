import { describe, expect, it } from "vitest";
import { clearUnstorableNumbers } from "./storable-numbers";

describe("clearUnstorableNumbers", () => {
  it("clears a pumping amount the server column cannot hold", () => {
    const result = clearUnstorableNumbers("pumping_sessions", {
      id: "p1",
      amount_ml: 14786.76,
      duration_seconds: 900,
    });

    expect(result.record).toEqual({ id: "p1", amount_ml: null, duration_seconds: 900 });
    expect(result.cleared).toEqual(["amount_ml"]);
  });

  it.each([
    ["the largest storable amount", 9999.99],
    ["a value that rounds down to the largest storable amount", 9999.994],
    ["an ordinary amount", 120],
  ])("keeps %s", (_description, amount) => {
    const result = clearUnstorableNumbers("feedings", { amount_ml: amount });

    expect(result.record).toEqual({ amount_ml: amount });
    expect(result.cleared).toEqual([]);
  });

  it.each([
    ["a value that rounds up past the column limit", 9999.995],
    ["a large negative value", -10000],
    ["infinity", Number.POSITIVE_INFINITY],
    ["not a number", Number.NaN],
  ])("clears %s", (_description, amount) => {
    const result = clearUnstorableNumbers("feedings", { amount_ml: amount });

    expect(result.record).toEqual({ amount_ml: null });
    expect(result.cleared).toEqual(["amount_ml"]);
  });

  it("checks each growth measurement against its own column size", () => {
    const result = clearUnstorableNumbers("growth_measurements", {
      weight_kg: 99.999,
      height_cm: 1000,
      head_cm: 45.5,
    });

    expect(result.record).toEqual({ weight_kg: 99.999, height_cm: null, head_cm: 45.5 });
    expect(result.cleared).toEqual(["height_cm"]);
  });

  it("leaves missing, empty and non-numeric fields alone", () => {
    const record = { amount_ml: null, notes: "12345678" };

    const result = clearUnstorableNumbers("pumping_sessions", record);

    expect(result.record).toBe(record);
    expect(result.cleared).toEqual([]);
  });

  it("leaves tables without limited number columns alone", () => {
    const record = { duration_seconds: 99999999 };

    const result = clearUnstorableNumbers("sleep_sessions", record);

    expect(result.record).toBe(record);
    expect(result.cleared).toEqual([]);
  });
});
