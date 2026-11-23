jest.unmock("@/contexts/notification-context");

jest.mock("@/services/push-token-service", () => ({
  savePushToken: jest.fn().mockResolvedValue({ error: null }),
  removePushToken: jest.fn().mockResolvedValue({ error: null }),
  getActivityNotificationsEnabled: jest.fn().mockResolvedValue(false),
  setActivityNotificationsEnabled: jest.fn().mockResolvedValue({ error: null }),
  saveDeviceToken: jest.fn().mockResolvedValue({ error: null }),
  upsertFeedingReminderPreference: jest.fn().mockResolvedValue({ error: null }),
  upsertWakeWindowPreference: jest.fn().mockResolvedValue({ error: null }),
}));

jest.mock("@/contexts/baby-context", () => ({
  useBaby: () => ({
    selectedBaby: { id: "baby-1", name: "Sofi" },
    babies: [{ id: "baby-1", name: "Sofi" }, { id: "baby-2", name: "Luka" }],
  }),
}));

jest.mock("@/utils/retry", () => ({
  withRetryResult: jest.fn().mockImplementation(async (fn) => {
    try {
      const data = await fn();
      return { success: true, data, attempts: 1 };
    } catch (error) {
      return { success: false, error, attempts: 1 };
    }
  }),
}));

import React, { useEffect } from "react";
import { render, screen, waitFor, act } from "@testing-library/react-native";
import { Text, View } from "react-native";
import type { NotificationSettings, PermissionStatus, TimerThresholds } from "@/types/notifications";
import { DEFAULT_NOTIFICATION_SETTINGS } from "@/constants/notifications";

const mockGetSettings = jest.fn();
const mockSaveSettings = jest.fn();
const mockGetFeedingReminderNotificationId = jest.fn();
const mockSaveFeedingReminderNotificationId = jest.fn();
const mockClearFeedingReminderNotificationId = jest.fn();
const mockGetInAppReminderEnabled = jest.fn();
const mockSetInAppReminderEnabled = jest.fn();

jest.mock("@/services/notification-storage", () => ({
  NotificationStorageService: {
    getSettings: () => mockGetSettings(),
    saveSettings: (settings: NotificationSettings) => mockSaveSettings(settings),
    getFeedingReminderNotificationId: (babyId: string) => mockGetFeedingReminderNotificationId(babyId),
    saveFeedingReminderNotificationId: (babyId: string, id: string) => mockSaveFeedingReminderNotificationId(babyId, id),
    clearFeedingReminderNotificationId: (babyId: string) => mockClearFeedingReminderNotificationId(babyId),
    clearSettings: jest.fn(),
    getInAppReminderEnabled: () => mockGetInAppReminderEnabled(),
    setInAppReminderEnabled: (enabled: boolean) => mockSetInAppReminderEnabled(enabled),
    getLastInAppReminderTime: jest.fn().mockResolvedValue(null),
    setLastInAppReminderTime: jest.fn(),
  },
}));

const mockSetupNotificationHandler = jest.fn();
const mockSetupAndroidChannels = jest.fn();
const mockGetPermissionStatus = jest.fn();
const mockRequestPermissions = jest.fn();
const mockScheduleNotification = jest.fn();
const mockCancelNotification = jest.fn();

jest.mock("@/services/notification-service", () => ({
  NotificationService: {
    setupNotificationHandler: () => mockSetupNotificationHandler(),
    setupAndroidChannels: () => mockSetupAndroidChannels(),
    getPermissionStatus: () => mockGetPermissionStatus(),
    requestPermissions: () => mockRequestPermissions(),
    scheduleNotification: (content: unknown, time: Date) => mockScheduleNotification(content, time),
    cancelNotification: (id: string) => mockCancelNotification(id),
    cancelAllNotifications: jest.fn(),
    getAllScheduledNotifications: jest.fn(),
    getNavigationRoute: jest.fn(),
    getExpoPushToken: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock("@/utils/notification-scheduler", () => ({
  calculateNextFeedingReminder: jest.fn((lastTime: Date | null, interval: number) => {
    if (!lastTime) return null;
    return new Date(lastTime.getTime() + interval * 60 * 60 * 1000);
  }),
  shouldSendTimerAlert: jest.fn((activityType: string, duration: number, settings: NotificationSettings) => {
    if (!settings.timerAlerts.enabled) return false;
    const threshold = settings.timerAlerts.thresholds[activityType as keyof typeof settings.timerAlerts.thresholds];
    return duration > threshold;
  }),
}));

// Mock the sanitizer to pass through content with sanitization applied
jest.mock("@/utils/notification-sanitizer", () => ({
  createSafeNotificationContent: jest.fn((content) => content),
}));

import { NotificationProvider, useNotifications } from "./notification-context";
import { upsertFeedingReminderPreference } from "@/services/push-token-service";
import { useNotificationIntegration } from "@/hooks/useNotificationIntegration";

function TestConsumer({ testID }: { testID: string }) {
  const notifications = useNotifications();
  return (
    <View testID={testID}>
      <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
      <Text testID="permission-status">{notifications.permissionStatus}</Text>
      <Text testID="feeding-enabled">
        {notifications.settings.feedingReminders.enabled ? "enabled" : "disabled"}
      </Text>
      <Text testID="feeding-interval">
        {notifications.settings.feedingReminders.intervalHours}
      </Text>
      <Text testID="timer-alerts-enabled">
        {notifications.settings.timerAlerts.enabled ? "enabled" : "disabled"}
      </Text>
      <Text testID="quiet-hours-enabled">
        {notifications.settings.quietHours.enabled ? "enabled" : "disabled"}
      </Text>
    </View>
  );
}

describe("NotificationContext", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSettings.mockResolvedValue(DEFAULT_NOTIFICATION_SETTINGS);
    mockGetPermissionStatus.mockResolvedValue("undetermined");
    mockSetupAndroidChannels.mockResolvedValue(undefined);
    mockSaveSettings.mockResolvedValue(undefined);
    mockGetFeedingReminderNotificationId.mockResolvedValue(null);
    mockSaveFeedingReminderNotificationId.mockResolvedValue(undefined);
    mockClearFeedingReminderNotificationId.mockResolvedValue(undefined);
    mockRequestPermissions.mockResolvedValue(true);
    mockScheduleNotification.mockResolvedValue("test-notification-id");
    mockCancelNotification.mockResolvedValue(undefined);
    mockGetInAppReminderEnabled.mockResolvedValue(false);
    mockSetInAppReminderEnabled.mockResolvedValue(undefined);
  });

  describe("useNotifications hook", () => {
    it("should throw error when used outside NotificationProvider", () => {
      const consoleError = jest
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        render(<TestConsumer testID="test" />);
      }).toThrow("useNotifications must be used within a NotificationProvider");

      consoleError.mockRestore();
    });
  });

  describe("NotificationProvider initialization", () => {
    it("should start in loading state", async () => {
      render(
        <NotificationProvider>
          <TestConsumer testID="test" />
        </NotificationProvider>
      );

      expect(screen.getByTestId("loading").props.children).toBe("loading");
    });

    it("should set isLoading to false after initialization", async () => {
      render(
        <NotificationProvider>
          <TestConsumer testID="test" />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });
    });

    it("should setup notification handler on mount", async () => {
      render(
        <NotificationProvider>
          <TestConsumer testID="test" />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      expect(mockSetupNotificationHandler).toHaveBeenCalled();
    });

    it("should setup Android channels on mount", async () => {
      render(
        <NotificationProvider>
          <TestConsumer testID="test" />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      expect(mockSetupAndroidChannels).toHaveBeenCalled();
    });

    it("should load stored settings on mount", async () => {
      const customSettings: NotificationSettings = {
        ...DEFAULT_NOTIFICATION_SETTINGS,
        feedingReminders: {
          enabled: true,
          intervalHours: 4,
        },
      };
      mockGetSettings.mockResolvedValue(customSettings);

      render(
        <NotificationProvider>
          <TestConsumer testID="test" />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      expect(screen.getByTestId("feeding-enabled").props.children).toBe("enabled");
      expect(screen.getByTestId("feeding-interval").props.children).toBe(4);
    });

    it("should load permission status on mount", async () => {
      mockGetPermissionStatus.mockResolvedValue("granted");

      render(
        <NotificationProvider>
          <TestConsumer testID="test" />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      expect(screen.getByTestId("permission-status").props.children).toBe("granted");
    });

    it("should use default settings on init", async () => {
      render(
        <NotificationProvider>
          <TestConsumer testID="test" />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      expect(screen.getByTestId("feeding-enabled").props.children).toBe("disabled");
      expect(screen.getByTestId("feeding-interval").props.children).toBe(3);
      expect(screen.getByTestId("timer-alerts-enabled").props.children).toBe("enabled");
    });
  });

  describe("updateSettings", () => {
    it("should update feeding reminder settings", async () => {
      let updateFn: ((partial: Partial<NotificationSettings>) => Promise<void>) | undefined;

      function UpdateTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          updateFn = notifications.updateSettings;
        }, [notifications.updateSettings]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
            <Text testID="feeding-enabled">
              {notifications.settings.feedingReminders.enabled ? "enabled" : "disabled"}
            </Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <UpdateTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      await act(async () => {
        if (updateFn) {
          await updateFn({
            feedingReminders: { enabled: true, intervalHours: 4 },
          });
        }
      });

      expect(screen.getByTestId("feeding-enabled").props.children).toBe("enabled");
      expect(mockSaveSettings).toHaveBeenCalled();
    });

    it("should save settings to storage", async () => {
      let updateFn: ((partial: Partial<NotificationSettings>) => Promise<void>) | undefined;

      function UpdateTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          updateFn = notifications.updateSettings;
        }, [notifications.updateSettings]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <UpdateTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      await act(async () => {
        if (updateFn) {
          await updateFn({
            quietHours: { enabled: true, startTime: "23:00", endTime: "06:00" },
          });
        }
      });

      expect(mockSaveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          quietHours: expect.objectContaining({
            enabled: true,
            startTime: "23:00",
            endTime: "06:00",
          }),
        })
      );
    });
  });

  describe("requestPermissions", () => {
    it("should request permissions and update status", async () => {
      mockRequestPermissions.mockResolvedValue(true);
      mockGetPermissionStatus.mockResolvedValueOnce("undetermined").mockResolvedValue("granted");

      let requestFn: (() => Promise<boolean>) | undefined;

      function PermissionTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          requestFn = notifications.requestPermissions;
        }, [notifications.requestPermissions]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
            <Text testID="permission-status">{notifications.permissionStatus}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <PermissionTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      let result: boolean | undefined;
      await act(async () => {
        if (requestFn) {
          result = await requestFn();
        }
      });

      expect(result).toBe(true);
      expect(mockRequestPermissions).toHaveBeenCalled();
      await waitFor(() => {
        expect(screen.getByTestId("permission-status").props.children).toBe("granted");
      });
    });
  });

  describe("scheduleFeedingReminder", () => {
    it("should not schedule if feeding reminders disabled", async () => {
      mockGetSettings.mockResolvedValue(DEFAULT_NOTIFICATION_SETTINGS);
      mockGetPermissionStatus.mockResolvedValue("granted");

      let scheduleFn: ((babyId: string, lastTime: Date) => Promise<void>) | undefined;

      function ScheduleTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          scheduleFn = notifications.scheduleFeedingReminder;
        }, [notifications.scheduleFeedingReminder]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <ScheduleTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      await act(async () => {
        if (scheduleFn) {
          await scheduleFn("test-baby-123", new Date());
        }
      });

      expect(mockScheduleNotification).not.toHaveBeenCalled();
    });

    it("should not schedule if permissions not granted", async () => {
      mockGetSettings.mockResolvedValue({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        feedingReminders: { enabled: true, intervalHours: 3 },
      });
      mockGetPermissionStatus.mockResolvedValue("denied");

      let scheduleFn: ((babyId: string, lastTime: Date) => Promise<void>) | undefined;

      function ScheduleTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          scheduleFn = notifications.scheduleFeedingReminder;
        }, [notifications.scheduleFeedingReminder]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <ScheduleTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      await act(async () => {
        if (scheduleFn) {
          await scheduleFn("test-baby-123", new Date());
        }
      });

      expect(mockScheduleNotification).not.toHaveBeenCalled();
    });

    it("should schedule notification when enabled and permissions granted", async () => {
      mockGetSettings.mockResolvedValue({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        feedingReminders: { enabled: true, intervalHours: 3 },
      });
      mockGetPermissionStatus.mockResolvedValue("granted");

      let scheduleFn: ((babyId: string, lastTime: Date) => Promise<void>) | undefined;

      function ScheduleTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          scheduleFn = notifications.scheduleFeedingReminder;
        }, [notifications.scheduleFeedingReminder]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <ScheduleTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      const lastFeedingTime = new Date();
      const testBabyId = "test-baby-123";

      await act(async () => {
        if (scheduleFn) {
          await scheduleFn(testBabyId, lastFeedingTime);
        }
      });

      expect(mockScheduleNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Feeding Reminder",
          data: expect.objectContaining({ type: "feeding_reminder", babyId: testBabyId }),
        }),
        expect.any(Date)
      );
      expect(mockSaveFeedingReminderNotificationId).toHaveBeenCalledWith(testBabyId, "test-notification-id");
    });

    it("should cancel existing reminder before scheduling new one", async () => {
      mockGetSettings.mockResolvedValue({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        feedingReminders: { enabled: true, intervalHours: 3 },
      });
      mockGetPermissionStatus.mockResolvedValue("granted");
      mockGetFeedingReminderNotificationId.mockResolvedValue("existing-notification-id");

      let scheduleFn: ((babyId: string, lastTime: Date) => Promise<void>) | undefined;

      function ScheduleTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          scheduleFn = notifications.scheduleFeedingReminder;
        }, [notifications.scheduleFeedingReminder]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <ScheduleTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      const testBabyId = "test-baby-123";

      await act(async () => {
        if (scheduleFn) {
          await scheduleFn(testBabyId, new Date());
        }
      });

      expect(mockCancelNotification).toHaveBeenCalledWith("existing-notification-id");
    });
  });

  describe("cancelFeedingReminder", () => {
    it("should cancel notification if one exists", async () => {
      mockGetFeedingReminderNotificationId.mockResolvedValue("existing-id");

      let cancelFn: ((babyId: string) => Promise<void>) | undefined;

      function CancelTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          cancelFn = notifications.cancelFeedingReminder;
        }, [notifications.cancelFeedingReminder]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <CancelTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      const testBabyId = "test-baby-123";

      await act(async () => {
        if (cancelFn) {
          await cancelFn(testBabyId);
        }
      });

      expect(mockCancelNotification).toHaveBeenCalledWith("existing-id");
      expect(mockClearFeedingReminderNotificationId).toHaveBeenCalledWith(testBabyId);
    });

    it("should not call cancel if no notification exists", async () => {
      mockGetFeedingReminderNotificationId.mockResolvedValue(null);

      let cancelFn: ((babyId: string) => Promise<void>) | undefined;

      function CancelTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          cancelFn = notifications.cancelFeedingReminder;
        }, [notifications.cancelFeedingReminder]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <CancelTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      await act(async () => {
        if (cancelFn) {
          await cancelFn("test-baby-123");
        }
      });

      expect(mockCancelNotification).not.toHaveBeenCalled();
      expect(mockClearFeedingReminderNotificationId).not.toHaveBeenCalled();
    });
  });

  describe("checkTimerAlert", () => {
    it("should return true when duration exceeds threshold", async () => {
      mockGetSettings.mockResolvedValue({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        timerAlerts: {
          enabled: true,
          thresholds: {
            breastfeeding: 60,
            pumping: 45,
            tummyTime: 30,
            nap: 180,
            nightSleep: 720,
          },
        },
      });

      let checkFn: ((type: keyof TimerThresholds, duration: number) => boolean) | undefined;

      function CheckTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          checkFn = notifications.checkTimerAlert;
        }, [notifications.checkTimerAlert]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <CheckTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      let result: boolean | undefined;
      await act(async () => {
        if (checkFn) {
          result = checkFn("breastfeeding", 65);
        }
      });

      expect(result).toBe(true);
    });

    it("should return false when duration is below threshold", async () => {
      mockGetSettings.mockResolvedValue({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        timerAlerts: {
          enabled: true,
          thresholds: {
            breastfeeding: 60,
            pumping: 45,
            tummyTime: 30,
            nap: 180,
            nightSleep: 720,
          },
        },
      });

      let checkFn: ((type: keyof TimerThresholds, duration: number) => boolean) | undefined;

      function CheckTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          checkFn = notifications.checkTimerAlert;
        }, [notifications.checkTimerAlert]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <CheckTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      let result: boolean | undefined;
      await act(async () => {
        if (checkFn) {
          result = checkFn("breastfeeding", 30);
        }
      });

      expect(result).toBe(false);
    });

    it("should return false when timer alerts are disabled", async () => {
      mockGetSettings.mockResolvedValue({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        timerAlerts: {
          enabled: false,
          thresholds: {
            breastfeeding: 60,
            pumping: 45,
            tummyTime: 30,
            nap: 180,
            nightSleep: 720,
          },
        },
      });

      let checkFn: ((type: keyof TimerThresholds, duration: number) => boolean) | undefined;

      function CheckTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          checkFn = notifications.checkTimerAlert;
        }, [notifications.checkTimerAlert]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <CheckTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      let result: boolean | undefined;
      await act(async () => {
        if (checkFn) {
          result = checkFn("breastfeeding", 65);
        }
      });

      expect(result).toBe(false);
    });
  });

  describe("context value", () => {
    it("should provide all required methods and properties", async () => {
      let contextValue: {
        settings?: NotificationSettings;
        permissionStatus?: PermissionStatus;
        isLoading?: boolean;
        updateSettings?: unknown;
        requestPermissions?: unknown;
        scheduleFeedingReminder?: unknown;
        cancelFeedingReminder?: unknown;
        checkTimerAlert?: unknown;
      } = {};

      function MethodsTestConsumer() {
        const notifications = useNotifications();
        useEffect(() => {
          contextValue = {
            settings: notifications.settings,
            permissionStatus: notifications.permissionStatus,
            isLoading: notifications.isLoading,
            updateSettings: notifications.updateSettings,
            requestPermissions: notifications.requestPermissions,
            scheduleFeedingReminder: notifications.scheduleFeedingReminder,
            cancelFeedingReminder: notifications.cancelFeedingReminder,
            checkTimerAlert: notifications.checkTimerAlert,
          };
        }, [notifications]);
        return (
          <View>
            <Text testID="loading">{notifications.isLoading ? "loading" : "ready"}</Text>
          </View>
        );
      }

      render(
        <NotificationProvider>
          <MethodsTestConsumer />
        </NotificationProvider>
      );

      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });

      expect(contextValue.settings).toBeDefined();
      expect(contextValue.permissionStatus).toBeDefined();
      expect(typeof contextValue.isLoading).toBe("boolean");
      expect(typeof contextValue.updateSettings).toBe("function");
      expect(typeof contextValue.requestPermissions).toBe("function");
      expect(typeof contextValue.scheduleFeedingReminder).toBe("function");
      expect(typeof contextValue.cancelFeedingReminder).toBe("function");
      expect(typeof contextValue.checkTimerAlert).toBe("function");
    });
  });

  describe("feeding reminder preference sync", () => {
    const mockUpsert = upsertFeedingReminderPreference as jest.Mock;
    let api: ReturnType<typeof useNotifications>;

    function ApiConsumer() {
      api = useNotifications();
      return <Text testID="loading">{api.isLoading ? "loading" : "ready"}</Text>;
    }

    async function renderSignedIn(userId: string | null) {
      render(
        <NotificationProvider>
          <ApiConsumer />
        </NotificationProvider>
      );
      await waitFor(() => {
        expect(screen.getByTestId("loading").props.children).toBe("ready");
      });
      await act(async () => {
        await api.registerPushTokenForUser(userId);
      });
    }

    beforeEach(() => {
      mockUpsert.mockResolvedValue({ error: null });
      mockGetSettings.mockResolvedValue({
        ...DEFAULT_NOTIFICATION_SETTINGS,
        feedingReminders: { enabled: true, intervalHours: 3 },
      });
    });

    it("writes the value just chosen, not the one from before the change", async () => {
      await renderSignedIn("user-1");

      await act(async () => {
        await api.updateSettings({ feedingReminders: { enabled: false, intervalHours: 3 } });
        await Promise.all(["baby-1", "baby-2"].map((id) => api.syncFeedingPreferenceForBaby(id)));
      });
      expect(mockUpsert.mock.calls).toEqual([
        ["baby-1", false, 3],
        ["baby-2", false, 3],
      ]);

      mockUpsert.mockClear();
      await act(async () => {
        await api.updateSettings({ feedingReminders: { enabled: false, intervalHours: 4 } });
        await api.syncFeedingPreferenceForBaby("baby-1");
      });
      expect(mockUpsert.mock.calls).toEqual([["baby-1", false, 4]]);
    });

    it("keeps writing the other babies and logs when one write fails", async () => {
      const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      mockUpsert.mockImplementation(async (babyId: string) => {
        if (babyId === "baby-1") throw new Error("offline");
        return { error: babyId === "baby-2" ? new Error("denied") : null };
      });
      await renderSignedIn("user-1");

      await act(async () => {
        await Promise.all(
          ["baby-1", "baby-2", "baby-3"].map((id) => api.syncFeedingPreferenceForBaby(id))
        );
      });

      expect(mockUpsert.mock.calls.map(([babyId]) => babyId)).toEqual(["baby-1", "baby-2", "baby-3"]);
      expect(errorSpy).toHaveBeenCalledTimes(2);
      errorSpy.mockRestore();
    });

    it("writes nothing while signed out", async () => {
      await renderSignedIn(null);

      await act(async () => {
        await api.updateSettings({ feedingReminders: { enabled: false, intervalHours: 3 } });
        await api.syncFeedingPreferenceForBaby("baby-1");
      });

      expect(mockUpsert).not.toHaveBeenCalled();
    });

    it("still writes the choice to the server when rescheduling this phone's reminders fails", async () => {
      const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      mockGetPermissionStatus.mockResolvedValue("granted");
      await renderSignedIn("user-1");
      await act(async () => {
        await api.scheduleFeedingReminder("baby-1", new Date(), "Sofi");
      });
      mockGetFeedingReminderNotificationId.mockResolvedValue("scheduled-id");
      mockCancelNotification.mockRejectedValue(new Error("scheduler unavailable"));

      await act(async () => {
        await api.updateSettings({ feedingReminders: { enabled: false, intervalHours: 3 } });
        await api.syncFeedingPreferenceForBaby("baby-1");
      });

      expect(mockUpsert.mock.calls).toEqual([["baby-1", false, 3]]);
      expect(mockSaveSettings).toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("sends the stored value, never the default, for every baby when a feeding screen opens", async () => {
      let finishLoading: (settings: NotificationSettings) => void = () => {};
      mockGetSettings.mockReturnValue(
        new Promise<NotificationSettings>((resolve) => {
          finishLoading = resolve;
        })
      );
      function FeedingScreen() {
        useNotificationIntegration();
        return null;
      }
      function Harness() {
        const { registerPushTokenForUser } = useNotifications();
        const [signedIn, setSignedIn] = React.useState(false);
        useEffect(() => {
          void registerPushTokenForUser("user-1").then(() => setSignedIn(true));
        }, [registerPushTokenForUser]);
        return signedIn ? <FeedingScreen /> : null;
      }

      render(
        <NotificationProvider>
          <Harness />
        </NotificationProvider>
      );
      await act(async () => {});
      expect(mockUpsert).not.toHaveBeenCalled();

      await act(async () => {
        finishLoading({
          ...DEFAULT_NOTIFICATION_SETTINGS,
          feedingReminders: { enabled: false, intervalHours: 4 },
        });
      });

      await waitFor(() => expect(mockUpsert).toHaveBeenCalled());
      expect(mockUpsert.mock.calls).toEqual([
        ["baby-1", false, 4],
        ["baby-2", false, 4],
      ]);
    });
  });
});
