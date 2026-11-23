import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import NotificationSettingsScreen from "./notifications";

const mockUpdateSettings = jest.fn();
const mockSyncFeedingPreferenceForBaby = jest.fn();
let mockFeedingReminders = { enabled: true, intervalHours: 3 };
let mockBabies = [{ id: "baby-1" }, { id: "baby-2" }, { id: "baby-3" }];

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
}));
jest.mock("@react-native-community/datetimepicker", () => "DateTimePicker");
jest.mock("react-native-date-picker", () => "RNDatePicker");
jest.mock("@/contexts", () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));
jest.mock("@/contexts/household-context", () => ({
  useHousehold: () => ({ members: [] }),
}));
jest.mock("@/contexts/baby-context", () => ({
  useBaby: () => ({ selectedBaby: mockBabies[1], babies: mockBabies }),
}));
jest.mock("@/contexts/notification-context", () => ({
  useNotifications: () => ({
    settings: {
      feedingReminders: mockFeedingReminders,
      timerAlerts: { enabled: false, thresholds: {} },
      quietHours: { enabled: false, startTime: "22:00", endTime: "07:00" },
      privacy: { showBabyName: false, showActivityDetails: true },
      wakeWindowReminders: { enabled: false },
    },
    permissionStatus: "granted",
    isLoading: false,
    inAppRemindersEnabled: false,
    activityNotificationsEnabled: false,
    updateSettings: mockUpdateSettings,
    requestPermissions: jest.fn(),
    setInAppRemindersEnabled: jest.fn(),
    setActivityNotificationsEnabled: jest.fn(),
    syncFeedingPreferenceForBaby: mockSyncFeedingPreferenceForBaby,
  }),
}));

describe("NotificationSettingsScreen feeding reminders", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFeedingReminders = { enabled: true, intervalHours: 3 };
    mockBabies = [{ id: "baby-1" }, { id: "baby-2" }, { id: "baby-3" }];
    mockUpdateSettings.mockResolvedValue(undefined);
    mockSyncFeedingPreferenceForBaby.mockResolvedValue(undefined);
  });

  const syncedBabies = () =>
    mockSyncFeedingPreferenceForBaby.mock.calls.map(([babyId]) => babyId);

  it.each([
    ["off", true, false],
    ["on", false, true],
  ])("syncs every baby after switching reminders %s", async (_name, before, after) => {
    mockFeedingReminders = { enabled: before, intervalHours: 3 };
    const screen = render(<NotificationSettingsScreen />);

    await act(async () => {
      fireEvent(screen.getByTestId("feeding-reminders-switch"), "valueChange", after);
    });

    expect(mockUpdateSettings).toHaveBeenCalledWith({
      feedingReminders: { enabled: after, intervalHours: 3 },
    });
    expect(syncedBabies()).toEqual(["baby-1", "baby-2", "baby-3"]);
    expect(mockUpdateSettings.mock.invocationCallOrder[0]).toBeLessThan(
      mockSyncFeedingPreferenceForBaby.mock.invocationCallOrder[0]
    );
  });

  it("syncs every baby after the interval changes", async () => {
    const screen = render(<NotificationSettingsScreen />);
    fireEvent.press(screen.getByText("settings.feedingReminderInterval"));

    await act(async () => {
      fireEvent.press(screen.getAllByText("settings.hoursInterval")[5]);
    });

    expect(mockUpdateSettings).toHaveBeenCalledWith({
      feedingReminders: { enabled: true, intervalHours: 4 },
    });
    expect(syncedBabies()).toEqual(["baby-1", "baby-2", "baby-3"]);
  });
});
