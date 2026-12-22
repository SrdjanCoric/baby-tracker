import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Circle } from "react-native-svg";
import type { StoredGrowthEntry } from "@/services/growth-storage";

const DAY_MS = 24 * 60 * 60 * 1000;
const BIRTH = new Date("2024-01-10T00:00:00.000Z");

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
      name: "Test",
      gender: "male",
      birthDate: "2024-01-10T00:00:00.000Z",
    },
  }),
}));

jest.mock("@/contexts/unit-context", () => ({
  useUnits: () => ({ weightUnit: "kg", heightUnit: "cm" }),
}));

jest.mock("@/components/NoBabyScreen", () => ({ NoBabyScreen: () => null }));

jest.mock("@/components", () => ({
  ...jest.requireActual("@/components/growth"),
}));

import GrowthChartsScreen from "./charts";

function atDay(
  day: number,
  values: Partial<Pick<StoredGrowthEntry, "weightKg" | "headCircumferenceCm">>
): StoredGrowthEntry {
  const measuredAt = new Date(BIRTH.getTime() + day * DAY_MS + DAY_MS / 2).toISOString();
  return {
    id: `day-${day}`,
    babyId: "baby-1",
    measuredAt,
    createdAt: measuredAt,
    updatedAt: measuredAt,
    ...values,
  };
}

const NOTE = "growth.percentilesUpTo24Months";
const CHART_TITLE = "growth.whoPercentiles";
// The badge above the chart. The chart legend only has P3, P15, P50, P85, P97.
const badge = (percentile: number) => screen.queryByText(`P${percentile}`);

describe("GrowthChartsScreen percentiles", () => {
  it("shows an average 2-year-old boy's head size as average", () => {
    mockHistory = [atDay(700, { headCircumferenceCm: 48.2 })];
    render(<GrowthChartsScreen />);
    fireEvent.press(screen.getByLabelText("growth.headCircumference"));

    expect(badge(52)).toBeTruthy();
  });

  it("shows the percentile on day 730 and stops on day 731", () => {
    mockHistory = [atDay(730, { weightKg: 12.15 })];
    const lastDay = render(<GrowthChartsScreen />);
    expect(badge(50)).toBeTruthy();
    expect(screen.queryByText(NOTE)).toBeNull();
    lastDay.unmount();

    mockHistory = [atDay(731, { weightKg: 12.15 })];
    render(<GrowthChartsScreen />);
    expect(screen.queryByText(/^P\d/)).toBeNull();
    expect(screen.getByText(NOTE)).toBeTruthy();
  });

  it("keeps a 30-month-old's measurement and explains the missing percentile", () => {
    mockHistory = [atDay(913, { weightKg: 13.4 })];
    render(<GrowthChartsScreen />);

    expect(screen.getByText("13.400")).toBeTruthy();
    expect(screen.getByText("13.40 kg")).toBeTruthy();
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(screen.queryByText(CHART_TITLE)).toBeNull();
    expect(screen.queryByText(/Normal|High|Low/)).toBeNull();
  });

  it("keeps the chart of an older child's first two years", () => {
    mockHistory = [atDay(913, { weightKg: 13.4 }), atDay(365, { weightKg: 9.6 })];
    render(<GrowthChartsScreen />);

    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(screen.getByText(CHART_TITLE)).toBeTruthy();
    expect(screen.UNSAFE_getAllByType(Circle)).toHaveLength(2);
    expect(screen.getByText("13.40 kg")).toBeTruthy();
    expect(screen.getByText("9.60 kg")).toBeTruthy();
  });
});
