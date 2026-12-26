import { describe, expect, it } from "vitest";
import {
  isHolidaySeason,
  isNewYearGreetingTime,
  isSnowfallHour,
  isSnowSeason,
  isSouthernTimeZone,
} from "./holiday-season";

describe("isHolidaySeason", () => {
  it.each([
    [new Date(2026, 11, 23, 23, 59, 59), false],
    [new Date(2026, 11, 24, 0, 0, 0), true],
    [new Date(2026, 11, 31, 23, 59, 59), true],
    [new Date(2027, 0, 1, 0, 0, 0), true],
    [new Date(2027, 0, 1, 23, 59, 59), true],
    [new Date(2027, 0, 2, 23, 59, 59), true],
    [new Date(2027, 0, 3, 0, 0, 0), false],
    [new Date(2027, 5, 24, 12), false],
    [new Date(2027, 11, 24, 0, 0, 0), true],
  ])("%s is %s", (date, expected) => {
    expect(isHolidaySeason(date)).toBe(expected);
  });
});

describe("isSnowfallHour", () => {
  it.each([
    [6, 59, false],
    [7, 0, true],
    [20, 59, true],
    [21, 0, false],
    [3, 0, false],
  ])("%i:%i is %s", (hour, minute, expected) => {
    expect(isSnowfallHour(new Date(2026, 11, 26, hour, minute))).toBe(expected);
  });
});

describe("isSnowSeason", () => {
  const christmas = new Date(2026, 11, 25, 12);

  it("snows in the north", () => {
    expect(isSnowSeason(christmas, "Europe/Belgrade")).toBe(true);
    expect(isSnowSeason(christmas, "America/New_York")).toBe(true);
  });

  it("does not snow where it is summer", () => {
    for (const zone of [
      "Australia/Sydney",
      "Pacific/Auckland",
      "America/Sao_Paulo",
      "America/Argentina/Buenos_Aires",
      "Africa/Johannesburg",
    ]) {
      expect(isSnowSeason(christmas, zone)).toBe(false);
    }
  });

  it("does not snow outside the season", () => {
    expect(isSnowSeason(new Date(2027, 0, 3, 12), "Europe/Belgrade")).toBe(false);
  });

  it("treats an unknown time zone as northern", () => {
    expect(isSouthernTimeZone(undefined)).toBe(false);
    expect(isSouthernTimeZone("Etc/Unknown")).toBe(false);
  });
});

describe("isNewYearGreetingTime", () => {
  it.each([
    [new Date(2027, 0, 1, 7, 59), false],
    [new Date(2027, 0, 1, 8, 0), true],
    [new Date(2027, 0, 1, 19, 59), true],
    [new Date(2027, 0, 1, 20, 0), false],
    [new Date(2026, 11, 31, 12), false],
    [new Date(2027, 0, 2, 7, 59), false],
    [new Date(2027, 0, 2, 8, 0), true],
    [new Date(2027, 0, 2, 19, 59), true],
    [new Date(2027, 0, 2, 20, 0), false],
    [new Date(2027, 0, 3, 12), false],
    [new Date(2028, 0, 1, 12), true],
  ])("%s is %s", (date, expected) => {
    expect(isNewYearGreetingTime(date)).toBe(expected);
  });
});
