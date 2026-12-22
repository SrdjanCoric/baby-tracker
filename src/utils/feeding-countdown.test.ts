import { describe, expect, it } from "vitest";
import { getFeedingCountdown } from "./feeding-countdown";

const NOW = new Date("2026-12-21T12:00:00.000Z").getTime();
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const remindersOn = { enabled: true, intervalHours: 3 };

describe("getFeedingCountdown", () => {
  it("counts down to the reminder interval from the start of the last feed", () => {
    expect(getFeedingCountdown(minutesAgo(60), remindersOn, NOW)).toEqual({ status: "upcoming", remainingMinutes: 120 });
    expect(getFeedingCountdown(minutesAgo(179), remindersOn, NOW)).toEqual({ status: "upcoming", remainingMinutes: 1 });
  });

  it("follows the interval the parent chose", () => {
    expect(getFeedingCountdown(minutesAgo(30), { enabled: true, intervalHours: 2.5 }, NOW)).toEqual({ status: "upcoming", remainingMinutes: 120 });
  });

  it("says a feed is due once the interval has passed", () => {
    expect(getFeedingCountdown(minutesAgo(180), remindersOn, NOW)).toEqual({ status: "due" });
    expect(getFeedingCountdown(minutesAgo(179.5), remindersOn, NOW)).toEqual({ status: "due" });
    expect(getFeedingCountdown(minutesAgo(600), remindersOn, NOW)).toEqual({ status: "due" });
  });

  it("shows nothing when feeding reminders are off", () => {
    expect(getFeedingCountdown(minutesAgo(60), { enabled: false, intervalHours: 3 }, NOW)).toBeNull();
  });

  it("shows nothing without a feed to count from", () => {
    expect(getFeedingCountdown(null, remindersOn, NOW)).toBeNull();
    expect(getFeedingCountdown(undefined, remindersOn, NOW)).toBeNull();
    expect(getFeedingCountdown("not a date", remindersOn, NOW)).toBeNull();
  });

  it("stops nagging when the last feed is more than a day old", () => {
    expect(getFeedingCountdown(minutesAgo(24 * 60), remindersOn, NOW)).toEqual({ status: "due" });
    expect(getFeedingCountdown(minutesAgo(24 * 60 + 1), remindersOn, NOW)).toBeNull();
  });

  it("does not count down from a feed saved in the future", () => {
    expect(getFeedingCountdown(minutesAgo(-30), remindersOn, NOW)).toEqual({ status: "upcoming", remainingMinutes: 180 });
  });

  it("ignores an interval that is not a positive number", () => {
    expect(getFeedingCountdown(minutesAgo(60), { enabled: true, intervalHours: 0 }, NOW)).toBeNull();
    expect(getFeedingCountdown(minutesAgo(60), { enabled: true, intervalHours: Number.NaN }, NOW)).toBeNull();
  });
});
