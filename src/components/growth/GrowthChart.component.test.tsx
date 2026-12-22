import React from "react";
import { render, screen } from "@testing-library/react-native";
import { Circle, Path } from "react-native-svg";
import { GrowthChart } from "./GrowthChart";

describe("GrowthChart percentile notation", () => {
  it("uses P notation for every percentile legend entry", () => {
    render(
      <GrowthChart gender="female" measurementType="weight" measurements={[]} />
    );

    expect(screen.getByText("P3")).toBeTruthy();
    expect(screen.getByText("P15")).toBeTruthy();
    expect(screen.getByText("P50 (median)")).toBeTruthy();
    expect(screen.getByText("P85")).toBeTruthy();
    expect(screen.getByText("P97")).toBeTruthy();
  });
});

describe("GrowthChart after 24 months", () => {
  const measurement = (id: string, ageMonths: number, value: number) => ({
    id,
    ageMonths,
    value,
    date: new Date("2026-06-01T09:00:00Z"),
  });
  const chartPaths = () =>
    screen.UNSAFE_getAllByType(Path).map((path) => path.props.d);

  it("leaves out measurements the WHO lines do not cover", () => {
    const covered = [measurement("a", 12, 9.6), measurement("b", 24, 12.2)];
    const first = render(
      <GrowthChart gender="male" measurementType="weight" measurements={covered} />
    );
    const expectedPaths = chartPaths();
    first.unmount();

    render(
      <GrowthChart
        gender="male"
        measurementType="weight"
        measurements={[...covered, measurement("c", 30, 40)]}
      />
    );

    expect(screen.UNSAFE_getAllByType(Circle)).toHaveLength(4);
    expect(chartPaths()).toEqual(expectedPaths);
  });
});
