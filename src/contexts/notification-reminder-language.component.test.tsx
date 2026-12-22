// The server writes feeding and nap reminders in the language saved on the push
// tokens, so the app saves its language whenever it saves a token or the language changes.

const mockSavePushToken = jest.fn();
const mockSaveDeviceToken = jest.fn();
const mockSavePushTokenLanguage = jest.fn();

jest.mock("@/services/push-token-service", () => ({
  savePushToken: (token: string) => mockSavePushToken(token),
  saveDeviceToken: (token: string) => mockSaveDeviceToken(token),
  savePushTokenLanguage: (language: string) => mockSavePushTokenLanguage(language),
  removePushToken: jest.fn().mockResolvedValue({ error: null }),
  getActivityNotificationsEnabled: jest.fn().mockResolvedValue(false),
  setActivityNotificationsEnabled: jest.fn().mockResolvedValue({ error: null }),
  upsertFeedingReminderPreference: jest.fn().mockResolvedValue({ error: null }),
  upsertWakeWindowPreference: jest.fn().mockResolvedValue({ error: null }),
}));

// Built inside the factory: the provider reads i18n as soon as it is imported.
jest.mock("@/i18n", () => {
  const listeners = new Set<() => void>();
  return {
    __esModule: true,
    default: {
      language: "pt-BR",
      listeners,
      t: (key: string) => key,
      on: (event: string, listener: () => void) => {
        if (event === "languageChanged") listeners.add(listener);
      },
      off: (event: string, listener: () => void) => {
        if (event === "languageChanged") listeners.delete(listener);
      },
    },
  };
});

jest.mock("@/services/notification-storage", () => ({
  NotificationStorageService: {
    getSettings: jest.fn().mockResolvedValue(null),
    saveSettings: jest.fn(),
    getFeedingReminderNotificationId: jest.fn().mockResolvedValue(null),
    saveFeedingReminderNotificationId: jest.fn(),
    clearFeedingReminderNotificationId: jest.fn(),
    clearSettings: jest.fn(),
    getInAppReminderEnabled: jest.fn().mockResolvedValue(false),
    setInAppReminderEnabled: jest.fn(),
    getLastInAppReminderTime: jest.fn().mockResolvedValue(null),
    setLastInAppReminderTime: jest.fn(),
  },
}));

jest.mock("@/services/notification-service", () => ({
  NotificationService: {
    setupNotificationHandler: jest.fn(),
    setupAndroidChannels: jest.fn().mockResolvedValue(undefined),
    getPermissionStatus: jest.fn().mockResolvedValue("granted"),
    requestPermissions: jest.fn().mockResolvedValue(true),
    scheduleNotification: jest.fn(),
    cancelNotification: jest.fn(),
    cancelAllNotifications: jest.fn(),
    getAllScheduledNotifications: jest.fn(),
    getNavigationRoute: jest.fn(),
    getExpoPushToken: jest.fn().mockResolvedValue("expo-token"),
    getDevicePushToken: jest.fn().mockResolvedValue("device-token"),
  },
}));

import React from "react";
import { act, render, waitFor } from "@testing-library/react-native";
import { NotificationProvider, useNotifications } from "./notification-context";

const mockI18n = jest.requireMock("@/i18n").default as { language: string; listeners: Set<() => void> };

type NotificationsApi = ReturnType<typeof useNotifications>;

async function renderProvider(): Promise<NotificationsApi> {
  let api: NotificationsApi | null = null;
  function Capture() {
    api = useNotifications();
    return null;
  }
  render(
    <NotificationProvider>
      <Capture />
    </NotificationProvider>
  );
  await waitFor(() => expect(api?.isLoading).toBe(false));
  return api as unknown as NotificationsApi;
}

function changeLanguage(language: string) {
  mockI18n.language = language;
  for (const listener of [...mockI18n.listeners]) listener();
}

describe("reminder language on push tokens", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockI18n.language = "pt-BR";
    mockSavePushToken.mockResolvedValue({ error: null });
    mockSaveDeviceToken.mockResolvedValue({ error: null });
    mockSavePushTokenLanguage.mockResolvedValue({ error: null });
  });

  it("saves the app language after saving the push tokens at sign-in", async () => {
    const api = await renderProvider();

    await act(async () => {
      await api.registerPushTokenForUser("user-1");
    });

    expect(mockSaveDeviceToken).toHaveBeenCalledWith("device-token");
    expect(mockSavePushTokenLanguage).toHaveBeenCalledWith("pt-BR");
    expect(mockSavePushTokenLanguage.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockSaveDeviceToken.mock.invocationCallOrder[0]
    );
  });

  it("saves a language chosen later in settings", async () => {
    const api = await renderProvider();
    await act(async () => {
      await api.registerPushTokenForUser("user-1");
    });
    mockSavePushTokenLanguage.mockClear();

    await act(async () => {
      changeLanguage("de");
    });

    expect(mockSavePushTokenLanguage).toHaveBeenCalledWith("de");
  });

  it("saves nothing for a language change while signed out", async () => {
    await renderProvider();

    await act(async () => {
      changeLanguage("de");
    });

    expect(mockSavePushTokenLanguage).not.toHaveBeenCalled();
  });

  it("still finishes sign-in when the language cannot be saved", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    mockSavePushTokenLanguage.mockRejectedValue(new Error("column does not exist"));
    const api = await renderProvider();

    await act(async () => {
      await expect(api.registerPushTokenForUser("user-1")).resolves.toBeUndefined();
    });

    expect(mockSavePushToken).toHaveBeenCalledWith("expo-token");
    expect(mockSaveDeviceToken).toHaveBeenCalledWith("device-token");
  });
});
