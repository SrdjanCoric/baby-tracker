import AsyncStorage from "@react-native-async-storage/async-storage";
import { getUserScopedKey } from "./storage-prefix";

export type TimerNoteActivity = "sleep" | "feeding" | "tummyTime" | "pumping";

const KEY_PREFIX = "@active_timer_note:";

function getNoteKey(activity: TimerNoteActivity, babyId: string): string {
  return getUserScopedKey(`${KEY_PREFIX}${activity}:${babyId}`);
}

/**
 * The note typed while a timer runs. It lives on this phone only, beside the
 * running timer of one baby and activity, and is cleared whenever that timer's
 * stored record is cleared, so it can never reach a later timer.
 */
export const TimerNoteStorage = {
  async get(activity: TimerNoteActivity, babyId: string): Promise<string> {
    return (await AsyncStorage.getItem(getNoteKey(activity, babyId))) ?? "";
  },

  /** The note as an entry stores it: trimmed, or undefined when blank. */
  async getForEntry(
    activity: TimerNoteActivity,
    babyId: string
  ): Promise<string | undefined> {
    return (await this.get(activity, babyId)).trim() || undefined;
  },

  async set(
    activity: TimerNoteActivity,
    babyId: string,
    note: string
  ): Promise<void> {
    await AsyncStorage.setItem(getNoteKey(activity, babyId), note);
  },

  async clear(activity: TimerNoteActivity, babyId: string): Promise<void> {
    await AsyncStorage.removeItem(getNoteKey(activity, babyId));
  },
};
