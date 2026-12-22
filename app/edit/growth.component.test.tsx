import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { clearKeys, typeKeys } from "@/__tests__/fixtures/type-keys";
import GrowthScreen from "../growth/index";
import EditGrowthScreen from "./growth";

const mockAdd = jest.fn();
const mockUpdate = jest.fn();
const mockStamp = "2026-08-07T08:00:00.000Z";
const mockMeasurements = [
  { id: "growth-1", babyId: "baby-1", weightKg: 4, measuredAt: mockStamp, createdAt: mockStamp, updatedAt: mockStamp },
];

jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null }));
jest.mock("@/contexts/growth-context", () => ({
  useGrowth: () => ({
    measurements: mockMeasurements,
    addMeasurement: mockAdd,
    updateMeasurement: (_id: string, input: unknown) => mockUpdate(input),
  }),
}));
jest.mock("@/contexts", () => ({
  useBaby: () => ({ selectedBaby: { id: "baby-1", name: "Sofi" } }),
  useUnits: () => ({ weightUnit: "kg", heightUnit: "cm" }),
  useTimeFormat: () => ({ timeFormat: "24h" }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ id: "growth-1" }),
}));
jest.mock("expo-router/react-navigation", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: jest.fn(),
}));

const weight = () => screen.getAllByPlaceholderText("0.0")[0];

async function save() {
  await act(async () => {
    fireEvent.press(screen.getByRole("button", { name: /^(common\.save|growth\.saveMeasurement)$/ }));
  });
}

describe.each([
  ["add", GrowthScreen, mockAdd],
  ["edit", EditGrowthScreen, mockUpdate],
] as const)("growth %s screen number entry", (name, Screen, saved) => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    render(<Screen />);
    clearKeys(weight);
  });

  afterEach(() => alertSpy.mockRestore());

  // Scales show grams, so three decimals are a normal weight here.
  it.each([["4,5", 4.5], ["4.5", 4.5], ["3,250", 3.25]])("saves %s as %s", async (text, expected) => {
    typeKeys(weight, text);
    await save();
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ weightKg: expected }));
  });

  it.each(["4,", "4.5.1", "4a", "abc"])("refuses %s with an error", async (text) => {
    typeKeys(weight, text);
    await save();
    expect(saved).not.toHaveBeenCalled();
    if (name === "edit") {
      expect(alertSpy).toHaveBeenCalledWith("growth.title", "validation.invalidAmount");
    } else {
      expect(screen.getByText("validation.invalidAmount")).toBeTruthy();
    }
  });
});
