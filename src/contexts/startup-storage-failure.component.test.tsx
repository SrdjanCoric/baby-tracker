import React from "react";
import { Text } from "react-native";
import { render, waitFor } from "@testing-library/react-native";
import { ThemeProvider, useTheme } from "./theme-context";
import { LanguageProvider, useLanguage } from "./language-context";
import { ThemeStorageService } from "@/services/theme-storage";
import { LanguageStorageService } from "@/services/language-storage";
import { readWhenStorageReadable } from "@/utils/storage-readable";

jest.mock("@/utils/storage-readable", () => ({
  readWhenStorageReadable: jest.fn((read: () => Promise<unknown>) => read()),
}));

jest.mock("@/services/theme-storage", () => ({
  ThemeStorageService: {
    getThemePreference: jest.fn(),
    setThemePreference: jest.fn(async () => undefined),
  },
}));

jest.mock("@/services/language-storage", () => ({
  LanguageStorageService: {
    getLanguagePreference: jest.fn(),
    setLanguagePreference: jest.fn(async () => undefined),
  },
}));

jest.mock("@/services/native-language-service", () => ({
  publishNativeLanguage: jest.fn(async () => undefined),
}));

jest.mock("expo-localization", () => ({ getLocales: jest.fn(() => [{ languageCode: "en" }]) }));

jest.mock("@/i18n", () => ({
  __esModule: true,
  default: { changeLanguage: jest.fn(async () => undefined) },
}));

const lockedError = new Error("Failed to read storage file. Operation not permitted");
const mockGetTheme = ThemeStorageService.getThemePreference as jest.Mock;
const mockGetLanguage = LanguageStorageService.getLanguagePreference as jest.Mock;
const mockReadWhenStorageReadable = readWhenStorageReadable as jest.Mock;

function ThemeProbe() {
  const { preference, isLoading } = useTheme();
  return <Text testID="theme">{isLoading ? "loading" : preference}</Text>;
}

function LanguageProbe() {
  const { language, isLoading } = useLanguage();
  return <Text testID="language">{isLoading ? "loading" : language}</Text>;
}

describe("startup preferences when storage cannot be read", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("reads the theme preference through the locked-storage retry", async () => {
    mockGetTheme.mockResolvedValue("dark");

    const { getByTestId } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );

    await waitFor(() => expect(getByTestId("theme").props.children).toBe("dark"));
    expect(mockReadWhenStorageReadable).toHaveBeenCalledTimes(1);
  });

  it("finishes loading with the system theme when the preference cannot be read", async () => {
    mockGetTheme.mockRejectedValue(lockedError);

    const { getByTestId } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );

    await waitFor(() => expect(getByTestId("theme").props.children).toBe("system"));
  });

  it("reads the language preference through the locked-storage retry", async () => {
    mockGetLanguage.mockResolvedValue("de");

    const { getByTestId } = render(
      <LanguageProvider>
        <LanguageProbe />
      </LanguageProvider>
    );

    await waitFor(() => expect(getByTestId("language").props.children).toBe("de"));
    expect(mockReadWhenStorageReadable).toHaveBeenCalledTimes(1);
  });

  it("finishes loading with the device language when the preference cannot be read", async () => {
    mockGetLanguage.mockRejectedValue(lockedError);

    const { getByTestId } = render(
      <LanguageProvider>
        <LanguageProbe />
      </LanguageProvider>
    );

    await waitFor(() => expect(getByTestId("language").props.children).toBe("system"));
  });
});
