import React, { createContext, useContext, useEffect, useCallback, useMemo, useState } from "react";
import { Appearance } from "react-native";
import { useColorScheme } from "nativewind";
import { ThemeStorageService } from "@/services/theme-storage";
import { readWhenStorageReadable } from "@/utils/storage-readable";
import {
  resolveThemeMode,
  toNativeColorScheme,
  type ThemePreference,
  type ThemeMode,
} from "@/utils/theme";

export {
  type ThemePreference,
  type ThemeMode,
};

// Re-export for tests
export { themeReducer, initialThemeState, type ThemeState, type ThemeAction } from "./theme-reducer";

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedMode: ThemeMode;
  isDark: boolean;
  isLoading: boolean;
  setThemePreference: (preference: ThemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// NativeWind's own setColorScheme("system") passes null to React Native, which
// crashes on Android, so the preference is applied through React Native directly.
function applyColorScheme(preference: ThemePreference) {
  Appearance.setColorScheme(toNativeColorScheme(preference));
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { colorScheme } = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>("system");
  const [isLoading, setIsLoading] = useState(true);

  // Load stored preference on mount
  useEffect(() => {
    const loadPreference = async () => {
      try {
        const storedPreference = await readWhenStorageReadable(() =>
          ThemeStorageService.getThemePreference()
        );
        setPreference(storedPreference);

        applyColorScheme(storedPreference);
      } catch {
        // Storage could not be read: keep following the system appearance.
      } finally {
        setIsLoading(false);
      }
    };
    void loadPreference();
  }, []);

  const handleSetThemePreference = useCallback(async (newPreference: ThemePreference) => {
    await ThemeStorageService.setThemePreference(newPreference);
    setPreference(newPreference);

    applyColorScheme(newPreference);
  }, []);

  const systemColorScheme = colorScheme === "dark" ? "dark" : "light";
  const resolvedMode = resolveThemeMode(preference, systemColorScheme);

  const isDark = resolvedMode === "dark";

  const value: ThemeContextValue = useMemo(() => ({
    preference,
    resolvedMode,
    isDark,
    isLoading,
    setThemePreference: handleSetThemePreference,
  }), [preference, resolvedMode, isDark, isLoading, handleSetThemePreference]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
