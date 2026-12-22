import { describe, expect, it, vi } from "vitest";
import type { BreastSide } from "@/constants/activities";
import { createFeedingTimerAdapter } from "@/services/timer-adapters/feeding-timer-adapter";
import { moveFeedingTimerStart, resolveFirstSide, type FeedingSideTimer } from "./feeding-side-time";

vi.mock("@/services/live-activity-service", () => ({}));
vi.mock("@/services/active-timer-service", () => ({}));
vi.mock("@/services/timer-conflict-notice", () => ({}));
vi.mock("@/services/timer-completion-service", () => ({}));
vi.mock("@/services/timer-lock-reconciliation", () => ({}));
vi.mock("@/services/timer-stop-coordinator", () => ({}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: {} }));
vi.mock("react-native", () => ({ Alert: {}, NativeModules: {}, Platform: { OS: "ios" } }));

interface Stretch { side: BreastSide; from: number; to: number }

function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** The app's bookkeeping, next to a plain list of who nursed when. */
class Session {
  start = 0;
  now = 0;
  timer: FeedingSideTimer;
  stretches: Stretch[] = [];
  first: BreastSide;
  steps: string[] = [];

  constructor(side: BreastSide, private readonly remembersFirstSide: boolean) {
    this.timer = {
      side,
      firstSide: remembersFirstSide ? side : undefined,
      leftAccumulatedSeconds: 0,
      rightAccumulatedSeconds: 0,
      currentSideStartedAt: new Date(0),
      isPaused: false,
      totalPausedMs: 0,
    };
    this.first = side;
    this.stretches.push({ side, from: 0, to: 0 });
  }

  wait(ms: number) {
    this.now += ms;
    if (!this.timer.isPaused) this.stretches.at(-1)!.to = this.now;
  }

  private bank() {
    const { timer } = this;
    const seconds = Math.floor((this.now - timer.currentSideStartedAt.getTime()) / 1000);
    if (timer.side !== "right") timer.leftAccumulatedSeconds += seconds;
    if (timer.side !== "left") timer.rightAccumulatedSeconds += seconds;
  }

  switchTo(side: BreastSide) {
    if (this.timer.isPaused) return;
    const firstSide = this.remembersFirstSide
      ? resolveFirstSide(this.timer, new Date(this.start))
      : undefined;
    this.bank();
    Object.assign(this.timer, { side, firstSide, currentSideStartedAt: new Date(this.now) });
    this.stretches.push({ side, from: this.now, to: this.now });
    this.steps.push(`switch ${side}@${this.now}`);
  }

  togglePause() {
    const { timer } = this;
    if (timer.isPaused) {
      timer.totalPausedMs += this.now - timer.pausedAt!.getTime();
      Object.assign(timer, { isPaused: false, pausedAt: undefined, currentSideStartedAt: new Date(this.now) });
      this.stretches.push({ side: timer.side!, from: this.now, to: this.now });
    } else {
      this.bank();
      Object.assign(timer, { isPaused: true, pausedAt: new Date(this.now) });
    }
    this.steps.push(`pause ${timer.isPaused}@${this.now}`);
  }

  moveStart(ms: number) {
    const newStart = this.start + ms;
    const end = this.timer.isPaused ? this.timer.pausedAt!.getTime() : this.now;
    // The app refuses these.
    if (newStart > end || (ms > 0 && this.timer.totalPausedMs > 0)) return;
    // A first side with only a few seconds left can round to nothing; either answer is fine.
    const current = this.stretches.at(-1)!;
    const earlier = this.stretches.slice(0, -1);
    const isEarlierFirst = (s: Stretch) => s.side === this.first;
    const length = (stretches: Stretch[]) => stretches.reduce((sum, s) => sum + s.to - s.from, 0);
    if (ms < 0 && earlier.length > 0 && length(earlier.filter(isEarlierFirst)) < 10_000) return;
    this.steps.push(`move ${ms}@${this.now}`);
    Object.assign(
      this.timer,
      moveFeedingTimerStart(this.timer, new Date(this.start), new Date(newStart))
    );
    this.start = newStart;
    if (ms < 0) {
      this.stretches.unshift({ side: this.first, from: newStart, to: newStart - ms });
      return;
    }
    // Take from the first side before the current stretch, then the rest, then the current one.
    const order = [
      ...earlier.filter(isEarlierFirst),
      ...earlier.filter((s) => s.side !== this.first && s.side !== current.side),
      ...earlier.filter((s) => s.side !== this.first && s.side === current.side),
      current,
    ];
    let left = ms;
    for (const stretch of order) {
      const cut = Math.min(left, stretch.to - stretch.from);
      stretch.from += cut;
      left -= cut;
    }
    this.first = order.find((s) => s.to > s.from || s === current)!.side;
    this.stretches = this.stretches.filter((s) => s === current || s.to > s.from);
  }

  stop() {
    const adapter = createFeedingTimerAdapter({ babyId: "b", dispatchRestoreTimer: () => {} });
    const { timer } = this;
    const end = timer.isPaused ? timer.pausedAt! : new Date(this.now);
    return adapter.buildRecord(new Date(this.start), end, {
      ...timer,
      type: "breast",
      currentSideStartedAt: timer.currentSideStartedAt.toISOString(),
      pausedAt: timer.pausedAt?.toISOString(),
      timerInstanceId: "t",
      activityId: "a",
    });
  }

  expected(side: "left" | "right") {
    return this.stretches
      .filter((s) => s.side === side || s.side === "both")
      .reduce((sum, s) => sum + (s.to - s.from) / 1000, 0);
  }
}

function play(seed: number, sides: BreastSide[], remembersFirstSide = true) {
  const random = randomFrom(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const session = new Session(pick(sides), remembersFirstSide);
  const steps = 1 + Math.floor(random() * 9);
  for (let step = 0; step < steps; step++) {
    session.wait(2_000 + Math.floor(random() * 600_000));
    const action = pick(["switch", "pause", "pause", "earlier", "later"] as const);
    if (action === "switch") session.switchTo(pick(sides));
    if (action === "pause") session.togglePause();
    if (action === "earlier") session.moveStart(-Math.floor(random() * 1_200_000));
    if (action === "later") session.moveStart(Math.floor(random() * 900_000));
  }
  session.wait(60_000 + Math.floor(random() * 300_000));
  return session;
}

describe("breastfeeding side times against a separate record of who nursed when", () => {
  it("adds up exactly and gives each side its own time over random histories", () => {
    for (let seed = 1; seed <= 20_000; seed++) {
      const session = play(seed, ["left", "right"]);
      const record = session.stop();
      const left = record.leftDurationSeconds ?? 0;
      const right = record.rightDurationSeconds ?? 0;
      const detail = `seed ${seed}: ${session.steps.join(", ")}`;
      expect(left + right, detail).toBe(record.durationSeconds);
      expect(Math.abs(left - session.expected("left")), detail).toBeLessThan(12);
      expect(Math.abs(right - session.expected("right")), detail).toBeLessThan(12);
    }
  });

  it("keeps everything on one side when only that side was used, also without a recorded first side", () => {
    for (let seed = 1; seed <= 5_000; seed++) {
      for (const side of ["left", "right"] as const) {
        const record = play(seed, [side], seed % 2 === 0).stop();
        expect(record.side).toBe(side);
        expect(record[side === "left" ? "leftDurationSeconds" : "rightDurationSeconds"]).toBe(
          record.durationSeconds
        );
        expect(record[side === "left" ? "rightDurationSeconds" : "leftDurationSeconds"]).toBeUndefined();
      }
      const both = play(seed, ["both"], seed % 2 === 0).stop();
      expect([both.leftDurationSeconds, both.rightDurationSeconds]).toEqual([
        both.durationSeconds,
        both.durationSeconds,
      ]);
    }
  });

  it("follows the same rules when both sides at once is mixed in", () => {
    for (let seed = 1; seed <= 20_000; seed++) {
      const session = play(seed, ["left", "right", "both"]);
      const record = session.stop();
      const detail = `seed ${seed}: ${session.steps.join(", ")}`;
      expect(Math.abs((record.leftDurationSeconds ?? 0) - session.expected("left")), detail).toBeLessThan(25);
      expect(Math.abs((record.rightDurationSeconds ?? 0) - session.expected("right")), detail).toBeLessThan(25);
    }
  });
});
