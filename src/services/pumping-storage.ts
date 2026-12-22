/**
 * Pumping storage service using AsyncStorage
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { withStorageLock } from "./activity-storage-lock";
import { settleImportJournal } from "./import/import-journal";
import type { BreastSide } from "@/constants/activities";
import { getUserScopedKey } from "./storage-prefix";
import { TimerNoteStorage } from "./timer-note-storage";
import type { TimerIdentity } from "./timer-completion-service";
import type { TimerLockReconciliationSnapshot } from "./timer-lock-reconciliation";

const PUMPINGS_KEY_PREFIX = "@pumpings:";
const ACTIVE_TIMER_KEY_PREFIX = "@active_pumping_timer:";

export interface StoredPumpingEntry {
  id: string;
  babyId: string;
  side: BreastSide;
  startedAt: string;
  endedAt?: string;
  durationSeconds?: number;
  pausedSeconds?: number;
  leftDurationSeconds?: number;
  rightDurationSeconds?: number;
  volumeMl?: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  loggedBy?: string;
}

export interface CreatePumpingInput {
  id?: string;
  babyId: string;
  side: BreastSide;
  startedAt: Date;
  endedAt?: Date;
  durationSeconds?: number;
  pausedSeconds?: number;
  leftDurationSeconds?: number;
  rightDurationSeconds?: number;
  volumeMl?: number;
  notes?: string;
}

export interface UpdatePumpingInput {
  // For clearable fields, null empties the stored value and undefined keeps it.
  startedAt?: Date;
  endedAt?: Date;
  durationSeconds?: number;
  /** `null` marks the side not tracked. */
  leftDurationSeconds?: number | null;
  rightDurationSeconds?: number | null;
  volumeMl?: number | null;
  notes?: string | null;
  side?: BreastSide;
}

/**
 * Per-side seconds were measured over the old interval, so a time edit that
 * does not resupply them marks both sides not tracked instead of keeping a
 * split that no longer adds up to the duration.
 */
export function clearStaleSidesOnTimeEdit(
  input: UpdatePumpingInput
): UpdatePumpingInput {
  const timeEdited =
    input.startedAt !== undefined ||
    input.endedAt !== undefined ||
    input.durationSeconds !== undefined;
  const sidesSupplied =
    input.leftDurationSeconds !== undefined ||
    input.rightDurationSeconds !== undefined;
  if (!timeEdited || sidesSupplied) return input;
  return { ...input, leftDurationSeconds: null, rightDurationSeconds: null };
}

export interface ActivePumpingTimerData extends Partial<TimerIdentity>, TimerLockReconciliationSnapshot {
  startedAt: string;
  side: BreastSide;
  leftAccumulatedSeconds?: number;
  rightAccumulatedSeconds?: number;
  currentSideStartedAt?: string;
  sidesUntracked?: boolean;
  liveActivityId?: string;
  isPaused?: boolean;
  pausedAt?: string;
  lastResumedAt?: string;
  totalPausedMs?: number;
}

function generateId(): string {
  return `pumping-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

function getPumpingsKey(babyId: string): string {
  return getUserScopedKey(`${PUMPINGS_KEY_PREFIX}${babyId}`);
}

function getActiveTimerKey(babyId: string): string {
  return getUserScopedKey(`${ACTIVE_TIMER_KEY_PREFIX}${babyId}`);
}

function isToday(date: Date): boolean {
  const today = new Date();
  return (
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear()
  );
}

async function readCollection(babyId: string): Promise<StoredPumpingEntry[]> {
  const data = await AsyncStorage.getItem(getPumpingsKey(babyId));
  if (!data) return [];
  return JSON.parse(data) as StoredPumpingEntry[];
}

export const PumpingStorageService = {
  async getAllPumpings(babyId: string): Promise<StoredPumpingEntry[]> {
    const key = getPumpingsKey(babyId);
    return withStorageLock(key, async () => {
      await settleImportJournal(key);
      return (await readCollection(babyId)).map(entry => ({
        ...entry,
        pausedSeconds: entry.pausedSeconds ?? 0,
      }));
    });
  },

  async getPumpingById(babyId: string, pumpingId: string): Promise<StoredPumpingEntry | null> {
    const pumpings = await this.getAllPumpings(babyId);
    return pumpings.find(p => p.id === pumpingId) ?? null;
  },

  async addPumping(input: CreatePumpingInput): Promise<StoredPumpingEntry> {
    const key = getPumpingsKey(input.babyId);
    return withStorageLock(key, async () => {
      await settleImportJournal(key);
      const pumpings = await readCollection(input.babyId);
      const id = input.id ?? generateId();
      const existing = pumpings.find((pumping) => pumping.id === id);
      if (existing) return existing;

      const now = new Date().toISOString();
      const newPumping: StoredPumpingEntry = {
        id,
        babyId: input.babyId,
        side: input.side,
        startedAt: input.startedAt.toISOString(),
        endedAt: input.endedAt?.toISOString(),
        durationSeconds: input.durationSeconds,
        pausedSeconds: input.pausedSeconds ?? 0,
        leftDurationSeconds: input.leftDurationSeconds,
        rightDurationSeconds: input.rightDurationSeconds,
        volumeMl: input.volumeMl,
        notes: input.notes,
        createdAt: now,
        updatedAt: now,
      };

      pumpings.push(newPumping);
      await AsyncStorage.setItem(
        getPumpingsKey(input.babyId),
        JSON.stringify(pumpings)
      );

      return newPumping;
    });
  },

  async updatePumping(
    babyId: string,
    pumpingId: string,
    requestedInput: UpdatePumpingInput
  ): Promise<StoredPumpingEntry | null> {
    const input = clearStaleSidesOnTimeEdit(requestedInput);
    const key = getPumpingsKey(babyId);
    return withStorageLock(key, async () => {
      await settleImportJournal(key);
      const pumpings = await readCollection(babyId);
      const index = pumpings.findIndex((p) => p.id === pumpingId);

      if (index === -1) return null;

      const updatedPumping: StoredPumpingEntry = {
        ...pumpings[index],
        ...(input.startedAt !== undefined && {
          startedAt: input.startedAt.toISOString(),
        }),
        ...(input.endedAt !== undefined && {
          endedAt: input.endedAt.toISOString(),
        }),
        ...(input.durationSeconds !== undefined && {
          durationSeconds: input.durationSeconds,
        }),
        ...(input.leftDurationSeconds !== undefined && {
          leftDurationSeconds: input.leftDurationSeconds ?? undefined,
        }),
        ...(input.rightDurationSeconds !== undefined && {
          rightDurationSeconds: input.rightDurationSeconds ?? undefined,
        }),
        ...(input.volumeMl !== undefined && { volumeMl: input.volumeMl ?? undefined }),
        ...(input.notes !== undefined && { notes: input.notes ?? undefined }),
        ...(input.side !== undefined && { side: input.side }),
        updatedAt: new Date().toISOString(),
      };

      pumpings[index] = updatedPumping;
      await AsyncStorage.setItem(
        getPumpingsKey(babyId),
        JSON.stringify(pumpings)
      );

      return updatedPumping;
    });
  },

  async deletePumping(babyId: string, pumpingId: string): Promise<boolean> {
    const key = getPumpingsKey(babyId);
    return withStorageLock(key, async () => {
      await settleImportJournal(key);
      const pumpings = await readCollection(babyId);
      const index = pumpings.findIndex((p) => p.id === pumpingId);

      if (index === -1) return false;

      pumpings.splice(index, 1);
      await AsyncStorage.setItem(
        getPumpingsKey(babyId),
        JSON.stringify(pumpings)
      );

      return true;
    });
  },

  async getLastPumping(babyId: string): Promise<StoredPumpingEntry | null> {
    const pumpings = await this.getAllPumpings(babyId);
    if (pumpings.length === 0) return null;

    const sorted = [...pumpings].sort((a, b) =>
      new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
    return sorted[0];
  },

  async getTodaysPumpings(babyId: string): Promise<StoredPumpingEntry[]> {
    const pumpings = await this.getAllPumpings(babyId);
    return pumpings.filter(p => isToday(new Date(p.startedAt)));
  },

  async getTodaysTotalVolume(babyId: string): Promise<number> {
    const todaysPumpings = await this.getTodaysPumpings(babyId);
    return todaysPumpings.reduce((sum, p) => sum + (p.volumeMl ?? 0), 0);
  },

  async getActiveTimer(babyId: string): Promise<ActivePumpingTimerData | null> {
    const data = await AsyncStorage.getItem(getActiveTimerKey(babyId));
    if (!data) return null;
    return JSON.parse(data) as ActivePumpingTimerData;
  },

  async setActiveTimer(babyId: string, timerData: ActivePumpingTimerData): Promise<void> {
    await AsyncStorage.setItem(getActiveTimerKey(babyId), JSON.stringify(timerData));
  },

  async clearActiveTimer(babyId: string): Promise<void> {
    await AsyncStorage.removeItem(getActiveTimerKey(babyId));
    await TimerNoteStorage.clear("pumping", babyId);
  },
};
