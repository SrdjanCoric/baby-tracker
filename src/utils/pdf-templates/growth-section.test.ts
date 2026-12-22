import { describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));

import { renderGrowthSection } from "./growth-section";
import type { GrowthReportStats } from "@/types/report";

function stats(points: Array<{ ageMonths: number; weight: number }>): GrowthReportStats {
  const measurements = points.map((point) => ({
    ...point,
    date: new Date("2026-06-01T09:00:00Z"),
  }));
  const latest = measurements[measurements.length - 1];
  return { measurements, latestWeight: { value: latest.weight, date: latest.date } };
}

const circles = (html: string) => html.match(/<circle/g)?.length ?? 0;

describe("PDF growth section after 24 months", () => {
  it("keeps the measurement but draws no empty WHO chart", () => {
    const html = renderGrowthSection(stats([{ ageMonths: 30, weight: 13.4 }]), "male", true);

    expect(html).toContain("13.400 kg");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("WHO reports.pdf.weight");
  });

  it("draws only the measurements the WHO lines cover", () => {
    const html = renderGrowthSection(
      stats([
        { ageMonths: 12, weight: 9.6 },
        { ageMonths: 24, weight: 12.2 },
        { ageMonths: 30, weight: 13.4 },
      ]),
      "male",
      true
    );

    expect(circles(html)).toBe(2);
    expect(html).toContain("13.400 kg");
  });
});
