import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { isNewYearGreetingTime } from "@/utils/holiday-season";

const LAST_GREETING_KEY = "@new_year_greeting_year";
// Longer than the birthday message's own delay, so that one always goes first.
const SHOW_DELAY_MS = 2000;
// After this the parent is busy with something else; the next app open gets the message.
const OPENING_WINDOW_MS = 15000;

type Status = "idle" | "waiting" | "visible";

const statusOnOpen = (): Status => (isNewYearGreetingTime(new Date()) ? "waiting" : "idle");

/**
 * The New Year message: once per phone each year, only just after the app is opened.
 * `canShow` must be true for the whole delay; `isPreempted` gives up until the next open.
 */
export function useNewYearGreeting({
  canShow,
  isPreempted,
}: {
  canShow: boolean;
  isPreempted: boolean;
}): {
  year: number;
  isVisible: boolean;
  /** True from the moment the message might appear until it is closed or ruled out. */
  isPending: boolean;
  dismiss: () => void;
} {
  const [status, setStatus] = useState<Status>(statusOnOpen);
  const [year, setYear] = useState(() => new Date().getFullYear());

  useEffect(() => {
    let wasInBackground = AppState.currentState === "background";
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        wasInBackground = true;
      } else if (state === "active" && wasInBackground) {
        wasInBackground = false;
        setStatus((current) => (current === "visible" ? current : statusOnOpen()));
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (status !== "waiting") return;
    if (isPreempted) {
      setStatus("idle");
      return;
    }
    const timer = setTimeout(() => {
      setStatus((current) => (current === "waiting" ? "idle" : current));
    }, OPENING_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [status, isPreempted]);

  useEffect(() => {
    if (status !== "waiting" || !canShow || isPreempted) return;
    let isCancelled = false;

    const timer = setTimeout(async () => {
      const now = new Date();
      const currentYear = String(now.getFullYear());
      let shouldShow = false;
      try {
        if (
          isNewYearGreetingTime(now) &&
          (await AsyncStorage.getItem(LAST_GREETING_KEY)) !== currentYear &&
          !isCancelled
        ) {
          // Saved when shown, so closing the app instead of the message cannot repeat it.
          await AsyncStorage.setItem(LAST_GREETING_KEY, currentYear);
          shouldShow = true;
        }
      } catch {
        // Without storage the message is skipped rather than shown on every open.
      }
      if (isCancelled && !shouldShow) return;
      setYear(now.getFullYear());
      setStatus(shouldShow ? "visible" : "idle");
    }, SHOW_DELAY_MS);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [status, canShow, isPreempted]);

  const dismiss = useCallback(() => setStatus("idle"), []);

  return { year, isVisible: status === "visible", isPending: status !== "idle", dismiss };
}
