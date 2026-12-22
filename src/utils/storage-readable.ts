import { AppState, type AppStateStatus } from "react-native";

/**
 * iOS can start the app in the background before the phone has been unlocked
 * since it restarted (app prewarming, background launches). Until that first
 * unlock the app's files are locked, so every AsyncStorage read fails with
 * "Operation not permitted".
 *
 * Runs `read`. When it fails and the app was not in the foreground at the
 * time, waits until the app comes to the foreground (which needs an unlocked
 * phone) and tries once more. A failure in the foreground is passed on.
 */
export async function readWhenStorageReadable<T>(read: () => Promise<T>): Promise<T> {
  const startedInForeground = AppState.currentState === "active";
  try {
    return await read();
  } catch (error) {
    if (startedInForeground) throw error;
  }
  await waitUntilForeground();
  return read();
}

function waitUntilForeground(): Promise<void> {
  if (AppState.currentState === "active") return Promise.resolve();
  return new Promise((resolve) => {
    const subscription = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state !== "active") return;
      subscription.remove();
      resolve();
    });
  });
}
