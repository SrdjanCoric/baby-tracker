import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

const mockReplace = jest.fn();
const mockAddDiaper = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: mockReplace }),
  useLocalSearchParams: () => ({}),
}));

jest.mock("@react-native-community/datetimepicker", () => "DateTimePicker");

jest.mock("@/contexts/diaper-context", () => ({
  useDiaper: () => ({ addDiaper: mockAddDiaper }),
}));

jest.mock("@/contexts", () => ({
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));

jest.mock("@/services/new-owner-onboarding-storage", () => ({
  NewOwnerOnboardingStorageService: { markActivitySaved: jest.fn() },
}));

import ManualDiaperScreen from "./manual";

describe("ManualDiaperScreen notes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAddDiaper.mockResolvedValue({ id: "diaper-1" });
  });

  it.each([
    ["a typed note, trimmed", "  green and runny \n", "green and runny"],
    ["no note when the field is empty", "", undefined],
    ["no note when it is only whitespace", "  \n ", undefined],
  ])("saves {'screen': 'ManualDiaperScreen'}", async (_name, typed, expected) => {
    render(<ManualDiaperScreen />);
    fireEvent.press(screen.getByRole("button", { name: "diaper.dirty" }));
    const field = screen.getByTestId("diaper-notes-input");
    expect(screen.getByText("diaper.notes")).toBeTruthy();
    expect(field.props.placeholder).toBe("diaper.notesPlaceholder");
    fireEvent.changeText(field, typed);
    fireEvent.press(screen.getByRole("button", { name: "diaper.logDiaper" }));

    await waitFor(() => expect(mockAddDiaper).toHaveBeenCalledTimes(1));
    expect(mockAddDiaper.mock.calls[0][0].notes).toBe(expected);
    expect(mockAddDiaper.mock.calls[0][0]).toMatchObject({ babyId: "baby-1", type: "dirty" });
  });

  it("keeps the chosen time and leaves for the tabs after saving", async () => {
    render(<ManualDiaperScreen />);
    fireEvent.press(screen.getByRole("button", { name: "diaper.wet" }));
    fireEvent.press(screen.getByRole("button", { name: "diaper.logDiaper" }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/(tabs)"));
    expect(mockAddDiaper.mock.calls[0][0].changedAt).toBeInstanceOf(Date);
  });
});
