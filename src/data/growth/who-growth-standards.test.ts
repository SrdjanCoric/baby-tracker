import { describe, expect, it } from "vitest";
import official from "@/__tests__/fixtures/who-official-lms.json";
import {
  calculatePercentileFromMeasurement,
  generatePercentileLine,
  getPercentileValue,
} from "@/utils/percentile-calculator";
import * as standards from "./who-growth-standards";
import type { Gender, GrowthMeasurementType } from "@/types/growth-chart";

const DAYS_PER_MONTH = 30.4375;

const TABLES: Array<{
  name:
    | "WEIGHT_BOYS"
    | "WEIGHT_GIRLS"
    | "HEIGHT_BOYS"
    | "HEIGHT_GIRLS"
    | "HEAD_BOYS"
    | "HEAD_GIRLS";
  type: GrowthMeasurementType;
  gender: Gender;
}> = [
  { name: "WEIGHT_BOYS", type: "weight", gender: "male" },
  { name: "WEIGHT_GIRLS", type: "weight", gender: "female" },
  { name: "HEIGHT_BOYS", type: "height", gender: "male" },
  { name: "HEIGHT_GIRLS", type: "height", gender: "female" },
  { name: "HEAD_BOYS", type: "head", gender: "male" },
  { name: "HEAD_GIRLS", type: "head", gender: "female" },
];

// Standard normal quantiles, so the expected values do not use the app's maths
const PERCENTILES: Array<[percentile: number, z: number]> = [
  [3, -1.880793608],
  [15, -1.036433389],
  [50, 0],
  [85, 1.036433389],
  [97, 1.880793608],
];

function officialValue(row: number[], z: number): number {
  const [L, M, S] = row;
  return Math.abs(L) < 1e-9
    ? M * Math.exp(S * z)
    : M * Math.pow(1 + L * S * z, 1 / L);
}

function largestError(
  { name, type, gender }: (typeof TABLES)[number],
  fromDay: number,
  toDay: number
): number {
  let largest = 0;
  for (let day = fromDay; day <= toDay; day++) {
    for (const [percentile, z] of PERCENTILES) {
      const value = officialValue(official[name].daily[day], z);
      const result = calculatePercentileFromMeasurement(
        gender,
        day / DAYS_PER_MONTH,
        value,
        type
      );
      largest = Math.max(largest, Math.abs(result!.percentile - percentile));
    }
  }
  return largest;
}

describe("WHO growth standards", () => {
  it.each(TABLES)("$name matches the official monthly table", ({ name }) => {
    expect(standards[name].map(({ L, M, S }) => [L, M, S])).toEqual(
      official[name].monthly
    );
    expect(standards[name].map(({ ageMonths }) => ageMonths)).toEqual(
      Array.from({ length: 25 }, (_, month) => month)
    );
  });

  it.each(TABLES)(
    "$name gives WHO's percentile on every day of the first 13 weeks",
    (table) => {
      expect(largestError(table, 0, 91)).toBeLessThan(0.01);
    }
  );

  it.each(TABLES)(
    "$name uses completed days, so the hour of the measurement does not matter",
    ({ name, type, gender }) => {
      for (const day of [0, 3, 8, 24, 60, 90]) {
        const average = official[name].daily[day][1];
        for (const hour of [0, 9, 23.5]) {
          const result = calculatePercentileFromMeasurement(
            gender,
            (day + hour / 24) / DAYS_PER_MONTH,
            average,
            type
          );
          expect(result!.percentile).toBeCloseTo(50, 3);
        }
      }
    }
  );

  it.each(TABLES)(
    "$name stays within 1.3 points of WHO's daily table up to 24 months",
    (table) => {
      expect(largestError(table, 92, 730)).toBeLessThan(1.3);
    }
  );

  it.each(TABLES)("$name has no jump at 13 weeks", ({ name, type, gender }) => {
    const officialPerDay =
      (official[name].daily[93][1] - official[name].daily[90][1]) / 3;
    const values = [90, 91, 91.2, 91.3125, 91.4, 92, 93].map((day) => ({
      day,
      value: getPercentileValue(gender, day / DAYS_PER_MONTH, 50, type),
    }));
    for (let i = 1; i < values.length; i++) {
      const perDay =
        (values[i].value - values[i - 1].value) /
        (values[i].day - values[i - 1].day);
      expect(perDay).toBeGreaterThan(officialPerDay * 0.8);
      expect(perDay).toBeLessThan(officialPerDay * 1.2);
    }
  });

  it.each(TABLES)(
    "$name chart lines follow WHO's daily values in the first 13 weeks",
    ({ name, type, gender }) => {
      for (const step of [0.5, 1]) {
        for (const [percentile, z] of PERCENTILES) {
          const line = generatePercentileLine(gender, type, percentile, 0, 24, step);
          const ages = line.map((point) => point.ageMonths);
          expect(ages).toEqual([...new Set(ages)].sort((a, b) => a - b));
          expect(ages[ages.length - 1]).toBe(24);
          official[name].daily.slice(0, 92).forEach((row, day) => {
            const point = line.find(
              ({ ageMonths }) => Math.abs(ageMonths * DAYS_PER_MONTH - day) < 1e-6
            );
            expect(point?.value).toBeCloseTo(officialValue(row, z), 4);
          });
        }
      }
    }
  );
});
