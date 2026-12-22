import AsyncStorage from "@react-native-async-storage/async-storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StoredSleepEntry } from "@/services/sleep-storage";
import type { SleepPredictionPresentation } from "@/utils/sleep-prediction-presentation";
import { SleepPredictionSaver, predictionToSave, type PredictionToSave } from "./saved-sleep-prediction";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@react-native-async-storage/async-storage", async () => await import("@/__mocks__/async-storage"));
vi.mock("@/services/supabase", () => ({ supabase: { rpc } }));

const at = (hour: number, minute = 0) => new Date(2026, 7, 14, hour, minute);
const sleeps = ([
  [at(-3), at(6)], [at(8), at(9)], [at(-30), at(-28)],
] as const).map(([start, end], index) => ({
  id: `sleep-${index}`, babyId: "baby", type: "nap", startedAt: start.toISOString(), endedAt: end.toISOString(),
})) as StoredSleepEntry[];

function onCard(
  effectiveCardState: SleepPredictionPresentation["effectiveCardState"],
  type?: "nap" | "bedtime",
  isOverdue = false
) {
  return predictionToSave({
    presentation: {
      cardState: effectiveCardState,
      effectiveCardState,
      prediction: type ? { type, predictedTime: at(11) } : null,
      isOverdue,
    } as SleepPredictionPresentation,
    userId: "user", babyId: "baby", sleeps,
  });
}

describe("predictionToSave", () => {
  it.each(["prediction", "need_more_data"] as const)("takes the time and type from the card: %s", (state) => {
    expect(onCard(state, "nap")).toEqual({
      userId: "user", babyId: "baby", kind: "nap", predictedAt: at(11).toISOString(),
      lastSleepId: "sleep-1", lastSleepEndedAt: at(9).toISOString(), recentSleepCount: 2, bedtimePassed: false,
    });
  });

  it("does not change when the time passes, so nothing is written again", () => {
    expect(onCard("overdue", "nap", true)).toEqual(onCard("prediction", "nap"));
    expect(onCard("nighttime", "bedtime", true)).toEqual({ ...onCard("prediction", "bedtime"), bedtimePassed: true });
  });

  it.each([
    "nighttime", "track_sleep", "sleeping_nap", "sleeping_night", "morning_confirmation", "setup_required",
    "under_two_months", "no_birthdate", null,
  ] as const)("clears when the card shows %s", (state) => {
    expect(onCard(state)).toMatchObject({ kind: null, predictedAt: null, lastSleepId: "sleep-1" });
  });

  it("clears when the card replaced a prediction with Nighttime", () => {
    expect(onCard("nighttime", "bedtime")).toMatchObject({ kind: null });
    expect(onCard("nighttime", "nap", true)).toMatchObject({ kind: null });
  });

  it.each(["loading", "computing"] as const)("waits while the card is %s", (state) => {
    expect(onCard(state)).toBeNull();
  });
});

describe("SleepPredictionSaver", () => {
  const nap: PredictionToSave = onCard("prediction", "nap")!;
  const later = { ...nap, predictedAt: at(11, 30).toISOString() };
  const cleared = onCard("nighttime")!;
  const saved = () => rpc.mock.calls.map(([, args]) => args.p_predicted_at);
  const settle = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
  let saver: SleepPredictionSaver;

  beforeEach(async () => {
    vi.useFakeTimers({ now: at(10) });
    await AsyncStorage.clear();
    rpc.mockReset().mockResolvedValue({ data: true, error: null });
    saver = new SleepPredictionSaver();
  });
  afterEach(() => { saver.stop(); vi.useRealTimers(); });

  it("writes once per change, with the newest value", async () => {
    saver.update(nap);
    saver.update(later);
    await settle();
    saver.update({ ...later });
    await settle();
    expect(rpc.mock.calls).toEqual([["save_sleep_prediction", {
      p_baby_id: "baby", p_kind: "nap", p_predicted_at: later.predictedAt,
      p_last_sleep_id: "sleep-1", p_last_sleep_ended_at: at(9).toISOString(), p_recent_sleep_count: 2,
    }]]);
  });

  it("does not write again after a restart, so it cannot replace a newer choice from another phone", async () => {
    saver.update(nap);
    await settle();
    saver.stop();
    saver = new SleepPredictionSaver();
    saver.update(nap);
    await settle();
    expect(saved()).toHaveLength(1);
  });

  it("confirms an unchanged prediction after 12 hours of use", async () => {
    saver.update(nap);
    await settle();
    vi.setSystemTime(at(23));
    saver.flush();
    await settle();
    expect(saved()).toHaveLength(2);
  });

  it.each([
    ["offline", { data: null, error: { message: "Network request failed", code: "" } }],
    ["behind the server", { data: false, error: null }],
  ])("tries again when the phone is %s, with the newest value", async (_, answer) => {
    rpc.mockResolvedValue(answer);
    saver.update(nap);
    await settle();
    expect(saved()).toHaveLength(1);
    await settle(60_000);
    expect(saved()).toHaveLength(2);
    rpc.mockResolvedValue({ data: true, error: null });
    saver.update(later);
    await settle();
    await settle(3_600_000);
    expect(saved()).toEqual([nap.predictedAt, nap.predictedAt, later.predictedAt]);
  });

  it("waits longer after each failure, at most 15 minutes, and tries at once when asked", async () => {
    rpc.mockRejectedValue(new Error("offline"));
    saver.update(nap);
    await settle(3 * 3_600_000);
    expect(saved().length).toBeGreaterThan(10);
    expect(saved().length).toBeLessThan(20);
    const before = saved().length;
    saver.flush();
    await settle(0);
    expect(saved()).toHaveLength(before + 1);
  });

  it("saves the previous baby at once when the baby changes", async () => {
    saver.update(nap);
    saver.update({ ...later, babyId: "sibling" });
    await settle();
    expect(rpc.mock.calls.map(([, args]) => [args.p_baby_id, args.p_predicted_at])).toEqual([
      ["baby", nap.predictedAt], ["sibling", later.predictedAt],
    ]);
  });

  it("keeps trying for the previous baby when it could not be saved before the switch", async () => {
    rpc.mockRejectedValue(new Error("offline"));
    saver.update(nap);
    await settle();
    saver.update({ ...later, babyId: "sibling" });
    await settle();
    rpc.mockReset().mockResolvedValue({ data: true, error: null });
    await settle(3_600_000);
    expect(rpc.mock.calls.map(([, args]) => [args.p_baby_id, args.p_predicted_at]).sort()).toEqual([
      ["baby", nap.predictedAt], ["sibling", later.predictedAt],
    ]);
  });

  it("sends only the newest prediction of a baby that was left and selected again", async () => {
    rpc.mockRejectedValue(new Error("offline"));
    saver.update(nap);
    await settle();
    saver.update({ ...nap, babyId: "sibling" });
    await settle();
    saver.update(later);
    rpc.mockReset().mockResolvedValue({ data: true, error: null });
    await settle(3_600_000);
    expect(rpc.mock.calls.filter(([, args]) => args.p_baby_id === "baby").map(([, args]) => args.p_predicted_at))
      .toEqual([later.predictedAt]);
  });

  it("stops trying for a baby that is no longer selected after a day", async () => {
    rpc.mockRejectedValue(new Error("offline"));
    saver.update(nap);
    await settle();
    saver.update({ ...nap, babyId: "sibling" });
    await settle(25 * 3_600_000);
    rpc.mockClear();
    await settle(3_600_000);
    expect(new Set(rpc.mock.calls.map(([, args]) => args.p_baby_id))).toEqual(new Set(["sibling"]));
  });

  it("keeps Nighttime when only the clock passed the bedtime", async () => {
    saver.update(cleared);
    await settle();
    saver.update({ ...onCard("nighttime", "bedtime", true)! });
    await settle();
    expect(saved()).toEqual([null]);
  });

  it("stops writing after sign-out", async () => {
    saver.update(nap);
    saver.stop();
    await settle();
    expect(rpc).not.toHaveBeenCalled();
  });
});
