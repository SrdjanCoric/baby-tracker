import AsyncStorage from "@react-native-async-storage/async-storage";

const BOTH_AT_ONCE_KEY = "@pumping_manual_both_at_once";
// Last value read or saved, so "Log past" opens with the switch in place instead of flipping after the storage read.
let cached = false;

export function cachedBothAtOnce(): boolean {
  return cached;
}

export async function loadBothAtOnce(): Promise<boolean> {
  try {
    cached = (await AsyncStorage.getItem(BOTH_AT_ONCE_KEY)) === "true";
  } catch {
    // Unavailable device storage keeps the last known position.
  }
  return cached;
}

export async function saveBothAtOnce(value: boolean): Promise<void> {
  cached = value;
  await AsyncStorage.setItem(BOTH_AT_ONCE_KEY, String(value)).catch(() => {});
}

export function resetBothAtOnceCache(): void {
  cached = false;
}
