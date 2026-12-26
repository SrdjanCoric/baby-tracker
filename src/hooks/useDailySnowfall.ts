import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { isSnowfallHour, isSnowSeason } from "@/utils/holiday-season";
import { localDateKey } from "@/utils/sleep-patterns";

const LAST_SNOWFALL_KEY = "@holiday_snowfall_day";
// Lets Home settle first, so timers that are still loading can hold the snow back.
const START_DELAY_MS = 1500;

/**
 * Plays the falling snow at most once a day while Home is open and free of timers.
 * If `canPlay` turns false part way, that day's snow stops for good.
 */
export function useDailySnowfall(canPlay: boolean): {
  isSnowing: boolean;
  endSnowfall: () => void;
} {
  const reduceMotion = useReducedMotion();
  const [isAppActive, setIsAppActive] = useState(AppState.currentState !== "background");
  const [isSnowing, setIsSnowing] = useState(false);
  const isAllowed = canPlay && isAppActive && !reduceMotion;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setIsAppActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!isAllowed) return;
    let isCancelled = false;

    const timer = setTimeout(async () => {
      const now = new Date();
      if (!isSnowSeason(now) || !isSnowfallHour(now)) return;
      try {
        const today = localDateKey(now);
        if ((await AsyncStorage.getItem(LAST_SNOWFALL_KEY)) === today || isCancelled) return;
        await AsyncStorage.setItem(LAST_SNOWFALL_KEY, today);
        if (!isCancelled) setIsSnowing(true);
      } catch {
        // Decoration only: without storage the snow is skipped rather than repeated.
      }
    }, START_DELAY_MS);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
      setIsSnowing(false);
    };
  }, [isAllowed]);

  const endSnowfall = useCallback(() => setIsSnowing(false), []);

  return { isSnowing: isSnowing && isAllowed, endSnowfall };
}
