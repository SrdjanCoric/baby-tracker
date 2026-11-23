import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockAddDiaper = jest.fn();
let mockCanGoBack = false;

jest.mock("expo-router", () => ({
  useRouter: () => ({
    back: mockBack,
    canGoBack: () => mockCanGoBack,
    push: jest.fn(),
    replace: mockReplace,
  }),
  useLocalSearchParams: () => ({}),
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => ({
      "common.close": "Close",
      "diaper.logDiaperChange": "Diaper",
    }[key] ?? key),
  }),
}));

jest.mock("@/contexts/diaper-context", () => ({
  useDiaper: () => ({ addDiaper: mockAddDiaper }),
}));

jest.mock("@/contexts", () => ({
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
}));

jest.mock("@/services/new-owner-onboarding-storage", () => ({
  NewOwnerOnboardingStorageService: { markActivitySaved: jest.fn() },
}));

import DiaperScreen from "./index";

describe("DiaperScreen exits", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanGoBack = false;
    mockAddDiaper.mockResolvedValue({ id: "diaper-1" });
  });

  it("lets a caregiver close a cold-opened diaper screen", () => {
    render(<DiaperScreen />);

    fireEvent.press(screen.getByRole("button", { name: "Close" }));

    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("returns to tabs after saving from a cold-opened diaper screen", async () => {
    render(<DiaperScreen />);
    fireEvent.press(screen.getByTestId("type-wet"));
    fireEvent.press(screen.getByTestId("save-button"));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    });
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("returns to the previous screen after saving a diaper change when history exists", async () => {
    mockCanGoBack = true;
    render(<DiaperScreen />);
    fireEvent.press(screen.getByTestId("type-wet"));
    fireEvent.press(screen.getByTestId("save-button"));

    await waitFor(() => {
      expect(mockBack).toHaveBeenCalledTimes(1);
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("returns to the previous screen when a caregiver closes the diaper screen with history", () => {
    mockCanGoBack = true;
    render(<DiaperScreen />);

    fireEvent.press(screen.getByRole("button", { name: "Close" }));

    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it.each([
    ["a typed note, trimmed", "  green and runny \n", "green and runny"],
    ["no note when the field is empty", "", undefined],
    ["no note when it is only whitespace", "  \n ", undefined],
  ])("saves {'screen': 'DiaperScreen'}", async (_name, typed, expected) => {
    render(<DiaperScreen />);
    fireEvent.press(screen.getByTestId("type-dirty"));
    const field = screen.getByTestId("diaper-notes-input");
    expect(screen.getByText("diaper.notes")).toBeTruthy();
    expect(field.props.placeholder).toBe("diaper.notesPlaceholder");
    fireEvent.changeText(field, typed);
    fireEvent.press(screen.getByTestId("save-button"));

    await waitFor(() => expect(mockAddDiaper).toHaveBeenCalledTimes(1));
    expect(mockAddDiaper.mock.calls[0][0].notes).toBe(expected);
    expect(mockAddDiaper.mock.calls[0][0]).toMatchObject({ babyId: "baby-1", type: "dirty" });
  });
});
