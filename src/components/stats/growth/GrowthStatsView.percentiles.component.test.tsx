import React from "react";
import { render, screen } from "@testing-library/react-native";
import type { StoredGrowthEntry } from "@/services/growth-storage";

let mockHistory: StoredGrowthEntry[] = [];
const mockGetMeasurementHistory = jest.fn(() => mockHistory);

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock("@/contexts/growth-context", () => ({
  useGrowth: () => ({ getMeasurementHistory: mockGetMeasurementHistory }),
}));

jest.mock("@/contexts/baby-context", () => ({
  useBaby: () => ({
    selectedBaby: {
      id: "baby-1",
      gender: "male",
      birthDate: "2024-01-10T00:00:00.000Z",
    },
  }),
}));

jest.mock("@/contexts", () => ({
  useUnits: () => ({ weightUnit: "kg", heightUnit: "cm" }),
}));

import { GrowthStatsView } from "./GrowthStatsView";

function measuredOnDay(day: number, weightKg: number): StoredGrowthEntry[] {
  const measuredAt = new Date(
    Date.UTC(2024, 0, 10, 12) + day * 24 * 60 * 60 * 1000
  ).toISOString();
  return [
    { id: "a", babyId: "baby-1", measuredAt, createdAt: measuredAt, updatedAt: measuredAt, weightKg },
  ];
}

// Uses the real percentile calculation
describe("GrowthStatsView percentiles", () => {
  it.each([
    { day: 3, weightKg: 3.3627, expected: "P50" },
    { day: 730, weightKg: 12.15, expected: "P50" },
  ])("shows $expected on day $day", ({ day, weightKg, expected }) => {
    mockHistory = measuredOnDay(day, weightKg);
    render(<GrowthStatsView />);

    expect(screen.getByText(expected)).toBeTruthy();
  });

  it.each([731, 913])("shows only the measurement on day %i", (day) => {
    mockHistory = measuredOnDay(day, 13.4);
    render(<GrowthStatsView />);

    expect(screen.getByText("13.400")).toBeTruthy();
    expect(screen.queryByText(/^P\d/)).toBeNull();
  });
});
