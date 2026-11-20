import { useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export type AmountActivity = "feeding" | "pumping";
export type AmountUnit = "oz" | "ml";
export const defaultAmounts = { ml: [30, 60, 90, 120, 150, 180], oz: [1, 2, 3, 4, 5, 6] };
type Listener = (key: string, amounts: number[]) => void;
const listeners = new Set<Listener>();
// Last list read or saved per key, so a screen opens on the saved amounts instead of flashing the defaults.
const cache = new Map<string, number[]>();

export function resetQuickAmountsCache() {
  cache.clear();
}

export function isQuickAmount(value: number, unit: AmountUnit) {
  if (unit === "ml") return Number.isInteger(value) && value >= 1 && value <= 500;
  return Number.isInteger(value * 2) && value >= 0.5 && value <= 16;
}

export function useQuickAmounts(activity: AmountActivity, unit: AmountUnit) {
  const key = `@quick_amounts/${activity}/${unit}`;
  const [loaded, setLoaded] = useState<{ key: string; amounts: number[] }>();
  useEffect(() => {
    let pendingRead = true;
    const receive: Listener = (changedKey, amounts) => {
      if (key === changedKey) {
        pendingRead = false;
        setLoaded({ key, amounts });
      }
    };
    listeners.add(receive);
    async function read() {
      let amounts = defaultAmounts[unit];
      try {
        const stored = await AsyncStorage.getItem(key);
        const values: unknown = stored && JSON.parse(stored);
        if (
          Array.isArray(values) &&
          values.length === 6 &&
          new Set(values).size === 6 &&
          values.every((value) => typeof value === "number" && isQuickAmount(value, unit))
        ) {
          amounts = values.sort((a, b) => a - b);
        }
      } catch {
        // Malformed or unavailable device storage starts with the six defaults.
      }
      if (pendingRead) {
        cache.set(key, amounts);
        setLoaded({ key, amounts });
      }
    }
    void read();
    return () => {
      pendingRead = false;
      listeners.delete(receive);
    };
  }, [key, unit]);

  async function save(amounts: number[]) {
    await AsyncStorage.setItem(key, JSON.stringify(amounts));
    cache.set(key, amounts);
    for (const receive of listeners) receive(key, amounts);
  }

  return {
    amounts: loaded?.key === key ? loaded.amounts : cache.get(key) ?? defaultAmounts[unit],
    ready: loaded?.key === key || cache.has(key),
    save,
  };
}
