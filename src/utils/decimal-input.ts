import type { DosageUnit } from "@/constants/activities";

interface DecimalInputOptions {
  /**
   * How to read one to three digits, a separator and three more digits, which can mean thousands:
   * - "unlessRound" (default) refuses "1,000" and "1,250" but reads "1,875" as 1.875. For fields
   *   where thousands are impossible, but a round one is more likely a slip than a decimal.
   * - "refuse" also refuses "1,875". For fields where thousands are possible.
   * - "accept" reads "3,250" as 3.25. For measurements normally given with three decimals.
   */
  threeDecimals?: "unlessRound" | "refuse" | "accept";
}

/**
 * Reads a typed number that may use a decimal comma or a decimal point.
 *
 * Returns undefined when nothing is entered, and null when the text is not one clear number, so
 * callers can show an error instead of saving a guess.
 */
export function parseDecimalInput(
  text: string,
  { threeDecimals = "unlessRound" }: DecimalInputOptions = {}
): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  if (!/^\d*[.,]?\d+$/.test(trimmed)) return null;
  const couldBeThousands = /^[1-9]\d{0,2}[.,]\d{3}$/.test(trimmed);
  if (couldBeThousands && threeDecimals !== "accept" && (threeDecimals === "refuse" || trimmed.endsWith("0"))) {
    return null;
  }
  const value = Number(trimmed.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

/** Reads a typed medicine amount. A dose in mg or drops can be a whole thousand, one in ml or tsp cannot. */
export function parseDosageInput(text: string, unit: DosageUnit): number | null | undefined {
  return parseDecimalInput(text, {
    threeDecimals: unit === "mg" || unit === "drops" ? "refuse" : "unlessRound",
  });
}
