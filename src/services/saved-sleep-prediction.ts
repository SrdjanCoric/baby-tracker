import AsyncStorage from "@react-native-async-storage/async-storage";

import type { StoredSleepEntry } from "@/services/sleep-storage";
import { supabase } from "@/services/supabase";
import { errorCode, reportIssue } from "@/utils/observability-sink";
import type { SleepPredictionPresentation } from "@/utils/sleep-prediction-presentation";

/**
 * Saves the nap or bedtime shown on the prediction card, so the server can send its reminder at
 * that time. The card's result is the only source; nothing is calculated again here.
 */

export interface PredictionToSave {
  userId: string;
  babyId: string;
  /** Null when the card shows no prediction. */
  kind: "nap" | "bedtime" | null;
  predictedAt: string | null;
  // What this phone knew. The server ignores a prediction made without a sleep it has.
  lastSleepId: string | null;
  lastSleepEndedAt: string | null;
  recentSleepCount: number;
  /** The card turned into Nighttime because the bedtime passed. */
  bedtimePassed: boolean;
}

interface LastSaved {
  content: string;
  kind: PredictionToSave["kind"];
  savedAt: number;
}

const DAY_MS = 24 * 60 * 60_000;
const SETTLE_MS = 500;
const FIRST_RETRY_MS = 60_000;
const LONGEST_RETRY_MS = 15 * 60_000;
/** The server stops trusting a prediction after 24 hours. */
const CONFIRM_AFTER_MS = 12 * 60 * 60_000;

/** Null while the card is still loading or computing: keep what was saved. */
export function predictionToSave({ presentation, userId, babyId, sleeps }: {
  presentation: SleepPredictionPresentation;
  userId: string;
  babyId: string;
  sleeps: readonly StoredSleepEntry[];
}): PredictionToSave | null {
  const { cardState, effectiveCardState, prediction, isOverdue } = presentation;
  if (cardState === "loading" || cardState === "computing") return null;

  const bedtimePassed = prediction?.type === "bedtime" && isOverdue;
  const shown = effectiveCardState !== "nighttime" || bedtimePassed ? prediction : null;

  let lastSleep: { id: string; end: number } | null = null;
  const ends: number[] = [];
  for (const sleep of sleeps) {
    if (!sleep.endedAt) continue;
    const end = new Date(sleep.endedAt).getTime();
    ends.push(end);
    if (!lastSleep || end > lastSleep.end) lastSleep = { id: sleep.id, end };
  }
  const dayBefore = (lastSleep?.end ?? 0) - DAY_MS;

  return {
    userId,
    babyId,
    kind: shown?.type ?? null,
    predictedAt: shown?.predictedTime.toISOString() ?? null,
    lastSleepId: lastSleep?.id ?? null,
    lastSleepEndedAt: lastSleep ? new Date(lastSleep.end).toISOString() : null,
    recentSleepCount: ends.filter((end) => end > dayBefore).length,
    bedtimePassed,
  };
}

function contentOf({ bedtimePassed: _, ...content }: PredictionToSave): string {
  return JSON.stringify(content);
}

function storageKey({ userId, babyId }: PredictionToSave): string {
  return `@saved_sleep_prediction:${userId}:${babyId}`;
}

// Kept on the phone, so reopening the app does not write the same prediction again and replace a
// newer one from another phone.
async function readLastSaved(value: PredictionToSave): Promise<LastSaved | null> {
  try {
    const stored = await AsyncStorage.getItem(storageKey(value));
    return stored ? JSON.parse(stored) as LastSaved : null;
  } catch {
    return null;
  }
}

/** False when it must be tried again: offline, or this phone has not received a newer sleep yet. */
async function send(value: PredictionToSave): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("save_sleep_prediction", {
      p_baby_id: value.babyId,
      p_kind: value.kind,
      p_predicted_at: value.predictedAt,
      p_last_sleep_id: value.lastSleepId,
      p_last_sleep_ended_at: value.lastSleepEndedAt,
      p_recent_sleep_count: value.recentSleepCount,
    });
    if (error?.code) {
      reportIssue({ name: "push.sleep_prediction_save_failed", area: "push", error, tags: { code: errorCode(error) } });
    }
    return !error && data === true;
  } catch {
    return false;
  }
}

interface Waiting {
  value: PredictionToSave;
  retryMs: number;
  since: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export class SleepPredictionSaver {
  private latest: PredictionToSave | null = null;
  /** Not saved yet, per baby, so switching babies does not drop a prediction made offline. */
  private waiting = new Map<string, Waiting>();
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;

  update(value: PredictionToSave): void {
    if (this.stopped) return;
    const previous = this.latest;
    if (
      previous && contentOf(previous) === contentOf(value) && previous.bedtimePassed === value.bedtimePassed
    ) return;
    if (previous && previous.babyId !== value.babyId && this.waiting.has(previous.babyId)) {
      this.enqueue(previous);
    }
    this.latest = value;
    this.cancelTimer(value.babyId);
    this.waiting.set(value.babyId, { value, retryMs: FIRST_RETRY_MS, since: Date.now(), timer: null });
    this.schedule(value, SETTLE_MS);
  }

  /** Saves now instead of waiting, for example before the app is suspended. */
  flush(): void {
    const values = [...this.waiting.values()].map((waiting) => waiting.value);
    // An unchanged prediction is confirmed too, once it is old enough.
    if (this.latest && !this.waiting.has(this.latest.babyId)) values.push(this.latest);
    values.forEach((value) => this.enqueue(value));
  }

  stop(): void {
    this.stopped = true;
    for (const babyId of this.waiting.keys()) this.cancelTimer(babyId);
    this.waiting.clear();
  }

  private enqueue(value: PredictionToSave): void {
    this.cancelTimer(value.babyId);
    if (this.stopped) return;
    this.queue = this.queue.then(() => this.save(value));
  }

  private async save(value: PredictionToSave): Promise<void> {
    const last = await readLastSaved(value);
    if (this.stopped || this.isReplaced(value)) return;
    const isSaved = last?.content === contentOf(value) && Date.now() - last.savedAt < CONFIRM_AFTER_MS;
    // The card already said Nighttime before this bedtime passed.
    const isStillNighttime = value.bedtimePassed && last !== null && last.kind === null;
    if (isSaved || isStillNighttime) return this.settle(value);

    if (await send(value)) {
      const saved: LastSaved = { content: contentOf(value), kind: value.kind, savedAt: Date.now() };
      await AsyncStorage.setItem(storageKey(value), JSON.stringify(saved)).catch(() => {});
      this.settle(value);
    } else {
      this.retryLater(value);
    }
  }

  private isReplaced(value: PredictionToSave): boolean {
    const waiting = this.waiting.get(value.babyId);
    if (waiting) return waiting.value !== value;
    return this.latest !== value;
  }

  private settle(value: PredictionToSave): void {
    if (this.isReplaced(value)) return;
    this.cancelTimer(value.babyId);
    this.waiting.delete(value.babyId);
  }

  private retryLater(value: PredictionToSave): void {
    if (this.stopped || this.isReplaced(value)) return;
    const waiting = this.waiting.get(value.babyId)
      ?? { value, retryMs: FIRST_RETRY_MS, since: Date.now(), timer: null };
    // The selected baby's prediction is kept up to date; another baby's is worthless after a day.
    if (this.latest?.babyId !== value.babyId && Date.now() - waiting.since > DAY_MS) {
      this.settle(value);
      return;
    }
    this.waiting.set(value.babyId, waiting);
    this.schedule(value, waiting.retryMs);
    waiting.retryMs = Math.min(waiting.retryMs * 2, LONGEST_RETRY_MS);
  }

  private schedule(value: PredictionToSave, ms: number): void {
    const waiting = this.waiting.get(value.babyId);
    if (!waiting) return;
    this.cancelTimer(value.babyId);
    waiting.timer = setTimeout(() => this.enqueue(value), ms);
  }

  private cancelTimer(babyId: string): void {
    const waiting = this.waiting.get(babyId);
    if (waiting?.timer) clearTimeout(waiting.timer);
    if (waiting) waiting.timer = null;
  }
}
