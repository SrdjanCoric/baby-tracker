import { describe, expect, it } from "vitest";
import {
  canSaveLength,
  endAtPickedMinute,
  endTimerAt,
  getEndTimeBounds,
  getEndTimeError,
  getTimerSeconds,
  getTimerStopTime,
  mustAskBeforeSaving,
  type LongTimer,
} from "./long-timer";

const START = new Date("2026-07-15T08:00:00.000Z");
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
const HOURS_41 = at(41 * 60);

const timer = (extra: Partial<LongTimer> = {}): LongTimer => ({
  startTime: START,
  isPaused: false,
  totalPausedMs: 0,
  ...extra,
});
const nursing = (extra: Partial<LongTimer> = {}): LongTimer =>
  timer({
    side: "left",
    leftAccumulatedSeconds: 0,
    rightAccumulatedSeconds: 0,
    currentSideStartedAt: START,
    ...extra,
  });

describe("when a stop has to ask", () => {
  it.each([
    ["sleep", 16],
    ["feeding", 4],
    ["pumping", 4],
    ["tummy_time", 4],
  ] as const)("asks for %s only past %s hours", (type, hours) => {
    expect(mustAskBeforeSaving(type, timer(), at(hours * 60))).toBe(false);
    expect(
      mustAskBeforeSaving(type, timer(), new Date(at(hours * 60).getTime() + 1000))
    ).toBe(true);
  });

  it("measures what would be saved: sleep keeps finished pauses, the others do not", () => {
    const paused = timer({ totalPausedMs: 2 * 3_600_000 });
    expect(mustAskBeforeSaving("sleep", paused, at(17 * 60))).toBe(true);
    expect(mustAskBeforeSaving("feeding", paused, at(5 * 60))).toBe(false);
    expect(mustAskBeforeSaving("feeding", paused, at(7 * 60))).toBe(true);
  });

  it("measures a timer left on pause up to the pause", () => {
    const paused = timer({ isPaused: true, pausedAt: at(60) });
    expect(getTimerStopTime(paused, undefined, HOURS_41)).toEqual(at(60));
  });

  it("does not trust a stop time from a clock that runs ahead", () => {
    expect(getTimerStopTime(timer(), at(120), at(60))).toEqual(at(60));
    expect(getTimerStopTime(timer(), at(30), at(60))).toEqual(at(30));
  });

  it("allows saving the length as it is only within the manual entry limits", () => {
    expect(canSaveLength("sleep", 24 * 3600)).toBe(true);
    expect(canSaveLength("sleep", 24 * 3600 + 1)).toBe(false);
    expect(canSaveLength("feeding", 4 * 3600)).toBe(false);
    expect(canSaveLength("pumping", 4 * 3600)).toBe(false);
    expect(canSaveLength("tummy_time", 4 * 3600)).toBe(false);
  });
});

describe("ending a timer at a chosen time", () => {
  it("ends before an open pause", () => {
    const ended = endTimerAt(
      timer({ isPaused: true, pausedAt: HOURS_41 }),
      at(30),
      HOURS_41
    );
    expect(getTimerSeconds("tummy_time", ended, at(30))).toBe(30 * 60);
  });

  it("leaves out a finished pause that came after the chosen end", () => {
    const resumed = timer({ totalPausedMs: 60 * 60_000, lastResumedAt: at(120) });
    // Paused from 60 to 120.
    expect(endTimerAt(resumed, at(45), HOURS_41).totalPausedMs).toBe(0);
    expect(endTimerAt(resumed, at(90), HOURS_41).totalPausedMs).toBe(30 * 60_000);
    expect(endTimerAt(resumed, at(150), HOURS_41).totalPausedMs).toBe(60 * 60_000);
  });

  it("gives the whole shortened feed to the only side used", () => {
    expect(endTimerAt(nursing(), at(20), HOURS_41)).toMatchObject({
      side: "left",
      leftAccumulatedSeconds: 20 * 60,
      rightAccumulatedSeconds: 0,
    });
  });

  it("keeps the first side and shortens the side that was left running", () => {
    const switched = nursing({
      side: "right",
      leftAccumulatedSeconds: 10 * 60,
      currentSideStartedAt: at(10),
    });
    expect(endTimerAt(switched, at(25), HOURS_41)).toMatchObject({
      side: "right",
      leftAccumulatedSeconds: 10 * 60,
      rightAccumulatedSeconds: 15 * 60,
    });
  });

  it("shortens the first side when the end is before the switch", () => {
    const switched = nursing({
      side: "right",
      leftAccumulatedSeconds: 10 * 60,
      currentSideStartedAt: at(10),
    });
    expect(endTimerAt(switched, at(6), HOURS_41)).toMatchObject({
      side: "left",
      leftAccumulatedSeconds: 6 * 60,
      rightAccumulatedSeconds: 0,
    });
  });

  it("shortens in the order left, right, left", () => {
    const back = nursing({
      leftAccumulatedSeconds: 10 * 60,
      rightAccumulatedSeconds: 10 * 60,
      currentSideStartedAt: at(20),
    });
    expect(endTimerAt(back, at(15), HOURS_41)).toMatchObject({
      side: "right",
      leftAccumulatedSeconds: 10 * 60,
      rightAccumulatedSeconds: 5 * 60,
    });
  });

  it("shortens banked minutes of a feed left on pause", () => {
    const paused = nursing({
      side: "right",
      leftAccumulatedSeconds: 10 * 60,
      rightAccumulatedSeconds: 290 * 60,
      currentSideStartedAt: at(10),
      isPaused: true,
      pausedAt: at(300),
    });
    expect(endTimerAt(paused, at(30), at(300))).toMatchObject({
      leftAccumulatedSeconds: 10 * 60,
      rightAccumulatedSeconds: 20 * 60,
    });
  });

  it("shortens the same side when it only continued after a pause", () => {
    // Left 0-10, right 10-20, pause 20-30, right again from 30.
    const resumed = nursing({
      side: "right",
      leftAccumulatedSeconds: 10 * 60,
      rightAccumulatedSeconds: 10 * 60,
      currentSideStartedAt: at(30),
      lastResumedAt: at(30),
      totalPausedMs: 10 * 60_000,
    });
    expect(endTimerAt(resumed, at(15), HOURS_41)).toMatchObject({
      side: "right",
      totalPausedMs: 0,
      leftAccumulatedSeconds: 10 * 60,
      rightAccumulatedSeconds: 5 * 60,
    });
  });

  it("shortens both sides together", () => {
    expect(
      endTimerAt(nursing({ side: "both" }), at(15), HOURS_41)
    ).toMatchObject({
      leftAccumulatedSeconds: 15 * 60,
      rightAccumulatedSeconds: 15 * 60,
    });
  });
});

describe("which end times can be chosen", () => {
  it("offers a minute after the start up to the manual entry limit", () => {
    expect(getEndTimeBounds("sleep", timer(), HOURS_41)).toEqual({
      minimumDate: at(1),
      maximumDate: at(24 * 60),
    });
    expect(getEndTimeBounds("pumping", timer(), HOURS_41).maximumDate).toEqual(at(60));
    expect(getEndTimeBounds("sleep", timer(), at(17 * 60)).maximumDate).toEqual(
      at(17 * 60)
    );
  });

  it("saves full minutes for a picked minute when the timer began partway through one", () => {
    const start = new Date(START.getTime() + 30_400);
    const running = timer({ startTime: start });
    const pick = (minutes: number, stoppedAt = HOURS_41) =>
      endAtPickedMinute(running, at(minutes), getEndTimeBounds("sleep", running, stoppedAt));

    expect(getTimerSeconds("sleep", running, pick(120))).toBe(2 * 60 * 60);
    expect(pick(120).getMinutes()).toBe(at(120).getMinutes());
    // Never after the stop.
    const stoppedAt = new Date(at(1000).getTime() + 10_000);
    expect(pick(1000, stoppedAt)).toEqual(stoppedAt);
    // Outside the limits nothing is corrected, so the reason is shown.
    expect(pick(1001, stoppedAt)).toEqual(at(1001));
    expect(pick(-5)).toEqual(at(-5));
  });

  it("rejects an end before the start, after the stop, too short or too long", () => {
    const error = (minutes: number) =>
      getEndTimeError("feeding", nursing(), at(minutes), HOURS_41);
    expect(error(-1)).toBe("validation.endTimeBeforeStart");
    expect(error(42 * 60)).toBe("validation.endTimeNotInFuture");
    expect(error(0.5)).toBe("validation.durationMinimum1m");
    expect(error(121)).toBe("validation.durationTooLong2h");
    expect(error(120)).toBeNull();
  });
});
