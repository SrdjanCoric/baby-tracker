import React from "react";
import { render, screen, within } from "@testing-library/react-native";
import type { StoredSleepEntry } from "@/services/sleep-storage";
import type { SleepPatternColors } from "./useSleepPatternColors";

let mockLanguage = "en";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, number | string>) => {
      if (key === "common.durationHM") {
        return mockLanguage === "de"
          ? `${options?.h}Std ${options?.m}Min`
          : `${options?.h}h ${options?.m}m`;
      }
      if (key === "common.durationH") {
        return mockLanguage === "de" ? `${options?.h}Std` : `${options?.h}h`;
      }
      if (key === "common.durationM") {
        return mockLanguage === "de" ? `${options?.m}Min` : `${options?.m}m`;
      }
      if (key === "sleepPatterns.avgNapTimeSubtitle") {
        return `per napping day · ${options?.nappingDays} of ${options?.days}`;
      }
      if (key === "sleepPatterns.napSlot") {
        return `Nap ${options?.slotNumber}`;
      }
      if (key === "sleepPatterns.napOccurrenceCount") {
        return `${options?.count} of ${options?.nappingDays} days`;
      }
      if (key === "sleepPatterns.recommended") {
        return `${options?.range}h recommended`;
      }
      return key;
    },
  }),
}));

jest.mock("./SleepDailyChart", () => {
  const { Text } = require("react-native");
  return {
    SleepDailyChart: ({ data }: { data: Array<{ dateKey: string }> }) => (
      <>
        <Text testID="daily-bar-count">{data.length}</Text>
        <Text testID="daily-bar-keys">{data.map((bar) => bar.dateKey).join(",")}</Text>
      </>
    ),
  };
});

jest.mock("./TrendChart", () => {
  const { Text } = require("react-native");
  return {
    TrendChart: () => <Text>trend</Text>,
  };
});

import { SummaryView } from "./SummaryView";

const colors: SleepPatternColors = {
  bgColor: "#fff",
  cardBg: "#fff",
  textPrimary: "#111",
  textSecondary: "#555",
  textTertiary: "#777",
  borderSubtle: "#ddd",
  gridLine: "#eee",
  accentColor: "#00f",
  nightColor: "#123",
  napColor: "#456",
  napTextColor: "#789",
  isDark: false,
};

function localISO(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0
): string {
  return new Date(year, month - 1, day, hour, minute, 0).toISOString();
}

function makeSleep(
  id: string,
  startedAt: string,
  endedAt: string,
  type: "nap" | "night" = "nap"
): StoredSleepEntry {
  return {
    id,
    babyId: "baby-1",
    type,
    startedAt,
    endedAt,
    durationSeconds: Math.floor(
      (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000
    ),
    createdAt: startedAt,
    updatedAt: endedAt,
  };
}

const sleeps = [
  makeSleep(
    "evening-fragment",
    localISO(2026, 7, 31, 20, 35),
    localISO(2026, 8, 1, 0, 20),
    "night"
  ),
  makeSleep(
    "morning-fragment",
    localISO(2026, 8, 1, 2, 15),
    localISO(2026, 8, 1, 6, 55),
    "night"
  ),
  makeSleep(
    "incomplete-current-day",
    localISO(2026, 8, 1, 12, 0),
    localISO(2026, 8, 1, 13, 0)
  ),
];

function renderSummary(timeFormat: "12h" | "24h") {
  return render(
    <SummaryView
      sleeps={sleeps}
      now={new Date(2026, 7, 1, 18, 0, 0)}
      timeFormat={timeFormat}
      dayStartHour={9}
      dayEndHour={21}
      colors={colors}
      isNewborn={false}
      locale="en"
      period={7}
      onPeriodChange={() => {}}
    />
  );
}

describe("SummaryView", () => {
  afterEach(() => {
    mockLanguage = "en";
    jest.useRealTimers();
  });


  it("shows only completed sleep days and the evening fragment as bedtime in both formats", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 7, 1, 18, 0, 0));

    const { rerender } = renderSummary("24h");

    const avgTotalSleepCard = screen.getByText(
      "sleepPatterns.avgTotalSleep"
    ).parent!.parent!;
    expect(within(avgTotalSleepCard).getByText("8h 25m")).toBeTruthy();
    expect(screen.getByText("20:35")).toBeTruthy();
    expect(screen.getByTestId("daily-bar-count").props.children).toBe(7);
    expect(screen.getByTestId("daily-bar-keys").props.children).toBe(
      "2026-07-25,2026-07-26,2026-07-27,2026-07-28,2026-07-29,2026-07-30,2026-07-31"
    );

    rerender(
      <SummaryView
        sleeps={sleeps}
        now={new Date(2026, 7, 1, 18, 0, 0)}
        timeFormat="12h"
        dayStartHour={9}
        dayEndHour={21}
        colors={colors}
        isNewborn={false}
        locale="en"
        period={7}
        onPeriodChange={() => {}}
      />
    );

    expect(screen.getByText("8:35 PM")).toBeTruthy();
  });

  it("shows average wake time beside average bedtime", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 7, 1, 18, 0, 0));

    renderSummary("24h");

    const wakeCard = screen.getByText("sleepPatterns.avgWakeTime").parent!
      .parent!;
    expect(within(wakeCard).getByText("6:55")).toBeTruthy();
  });

  it("shows average nap time with its napping-day divisor", () => {
    const divergentSleeps = [
      makeSleep(
        "night-only",
        localISO(2025, 3, 4, 20),
        localISO(2025, 3, 4, 23),
    "night"
      ),
      makeSleep(
        "first-short-nap",
        localISO(2025, 3, 5, 10),
        localISO(2025, 3, 5, 10, 30)
      ),
      makeSleep(
        "second-short-nap",
        localISO(2025, 3, 5, 14),
        localISO(2025, 3, 5, 14, 30)
      ),
      makeSleep(
        "long-nap",
        localISO(2025, 3, 6, 10),
        localISO(2025, 3, 6, 12)
      ),
    ];

    render(
      <SummaryView
        sleeps={divergentSleeps}
        now={new Date(2025, 2, 8, 12, 0, 0)}
        timeFormat="24h"
        dayStartHour={6}
        dayEndHour={19}
        colors={colors}
        isNewborn={false}
        locale="en"
        period={7}
        onPeriodChange={() => {}}
      />
    );

    expect(screen.getByText("sleepPatterns.avgNapTime")).toBeTruthy();
    expect(screen.getByText("1h 30m")).toBeTruthy();
    expect(screen.getAllByText("2h").length).toBeGreaterThan(0);
    expect(screen.getByText("per napping day · 2 of 7")).toBeTruthy();
  });

  it("shows the evidence-based range for the baby's age", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-06-01T12:00:00.000Z"));

    render(
      <SummaryView
        sleeps={[]}
        now={new Date("2026-06-01T12:00:00.000Z")}
        timeFormat="24h"
        dayStartHour={6}
        dayEndHour={19}
        colors={colors}
        isNewborn={false}
        locale="en"
        birthDate="2026-01-01T12:00:00.000Z"
        period={7}
        onPeriodChange={() => {}}
      />
    );

    expect(screen.getByText("12–16h recommended")).toBeTruthy();
  });

  it("shows a zero napping-day divisor when the range has no naps", () => {
    render(
      <SummaryView
        sleeps={[
          makeSleep(
            "night-only",
            localISO(2025, 3, 6, 20),
            localISO(2025, 3, 6, 23),
    "night"
          ),
        ]}
        now={new Date(2025, 2, 8, 12, 0, 0)}
        timeFormat="24h"
        dayStartHour={6}
        dayEndHour={19}
        colors={colors}
        isNewborn={false}
        locale="en"
        period={7}
        onPeriodChange={() => {}}
      />
    );

    expect(screen.getAllByText("0m").length).toBeGreaterThan(0);
    expect(screen.getByText("per napping day · 0 of 7")).toBeTruthy();
  });

  it("shows qualifying nap slots with their occurrence count and hides failing rows", () => {
    const scheduleSleeps = [3, 4, 5].flatMap((day) => {
      const firstNapStart = localISO(2025, 3, day, 9);
      const naps = [
        makeSleep(
          `first-${day}`,
          firstNapStart,
          new Date(
            new Date(firstNapStart).getTime() + (day - 2) * 30 * 60 * 1000
          ).toISOString()
        ),
      ];
      if (day < 5) {
        naps.push(
          makeSleep(
            `second-${day}`,
            localISO(2025, 3, day, 13),
            localISO(2025, 3, day, 13, 30)
          )
        );
      }
      return naps;
    });

    render(
      <SummaryView
        sleeps={scheduleSleeps}
        now={new Date(2025, 2, 8, 12, 0, 0)}
        timeFormat="24h"
        dayStartHour={6}
        dayEndHour={19}
        colors={colors}
        isNewborn={false}
        locale="en"
        period={7}
        onPeriodChange={() => {}}
      />
    );

    expect(screen.getByText("sleepPatterns.napSchedule")).toBeTruthy();
    expect(screen.getByText("Nap 1")).toBeTruthy();
    expect(screen.getByText("3 of 3 days")).toBeTruthy();
    expect(screen.getAllByText("1h").length).toBeGreaterThan(0);
    expect(screen.getByText("9:00")).toBeTruthy();
    expect(screen.queryByText("Nap 2")).toBeNull();
  });

  it("localizes a nap schedule duration", () => {
    mockLanguage = "de";
    const scheduleSleeps = [3, 4, 5].map((day) =>
      makeSleep(
        `nap-${day}`,
        localISO(2025, 3, day, 9),
        localISO(2025, 3, day, 10, 30)
      )
    );

    render(
      <SummaryView
        sleeps={scheduleSleeps}
        now={new Date(2025, 2, 8, 12, 0, 0)}
        timeFormat="24h"
        dayStartHour={6}
        dayEndHour={19}
        colors={colors}
        isNewborn={false}
        locale="de"
        period={7}
        onPeriodChange={() => {}}
      />
    );

    // The slot, and the tiles and overview row that show the same length.
    expect(screen.getAllByText("1Std 30Min").length).toBeGreaterThan(0);
  });

  it("omits the nap schedule panel when no slot qualifies", () => {
    render(
      <SummaryView
        sleeps={[
          makeSleep(
            "nap-one",
            localISO(2025, 3, 5, 9),
            localISO(2025, 3, 5, 10)
          ),
          makeSleep(
            "nap-two",
            localISO(2025, 3, 6, 9),
            localISO(2025, 3, 6, 10)
          ),
        ]}
        now={new Date(2025, 2, 8, 12, 0, 0)}
        timeFormat="24h"
        dayStartHour={6}
        dayEndHour={19}
        colors={colors}
        isNewborn={false}
        locale="en"
        period={7}
        onPeriodChange={() => {}}
      />
    );

    expect(screen.queryByText("sleepPatterns.napSchedule")).toBeNull();
  });

  describe("Daily Overview", () => {
    const now = new Date(2026, 2, 11, 10, 0, 0);
    const weekSleeps = [
      makeSleep("nap-a", localISO(2026, 3, 10, 13), localISO(2026, 3, 10, 13, 40)),
      makeSleep("nap-b", localISO(2026, 3, 10, 13, 50), localISO(2026, 3, 10, 14, 30)),
      makeSleep("night", localISO(2026, 3, 10, 20), localISO(2026, 3, 11, 6), "night"),
      makeSleep("old-nap", localISO(2026, 2, 20, 10), localISO(2026, 2, 20, 11, 30)),
    ];

    function renderOverview(
      props: Partial<React.ComponentProps<typeof SummaryView>> = {}
    ) {
      return render(
        <SummaryView
          sleeps={weekSleeps}
          now={now}
          timeFormat="24h"
          dayStartHour={7}
          dayEndHour={20}
          colors={colors}
          isNewborn={false}
          locale="en"
          period={7}
          onPeriodChange={() => {}}
          {...props}
        />
      );
    }
    const rowTexts = (dateKey: string) =>
      within(screen.getByTestId(`daily-overview-row-${dateKey}`))
        .getAllByText(/.*/)
        .map((node) => node.props.children);
    const isLastCard = () => {
      const card = screen.getByTestId("daily-overview-card");
      const siblings = card.parent!.children;
      return siblings[siblings.length - 1] === card;
    };

    it("lists each finished day, newest first, under five column headers", () => {
      renderOverview();
      const card = within(screen.getByTestId("daily-overview-card"));

      expect(card.getByText("sleepPatterns.dailyOverview")).toBeTruthy();
      for (const header of [
        "sleepPatterns.day",
        "sleepPatterns.napTime",
        "sleepPatterns.nightSleep",
        "sleepPatterns.napCountColumn",
        "sleepPatterns.totalSleep",
      ]) {
        expect(card.getByText(header)).toBeTruthy();
      }
      expect(
        card.getAllByTestId(/^daily-overview-row-/).map((row) => row.props.testID)
      ).toEqual(
        [10, 9, 8, 7, 6, 5, 4].map(
          (day) => `daily-overview-row-2026-03-${String(day).padStart(2, "0")}`
        )
      );
      expect(rowTexts("2026-03-10")).toEqual(["Tue", "Mar 10", "1h 20m", "10h", "1", "11h 20m"]);
      expect(rowTexts("2026-03-09")).toEqual(["Mon", "Mar 9", "0m", "0m", "0", "0m"]);
      expect(screen.queryByTestId("daily-overview-row-2026-03-11")).toBeNull();
    });

    it("writes durations with the app language's units, in the rows and the average tiles", () => {
      mockLanguage = "de";
      renderOverview({ locale: "de" });

      expect(rowTexts("2026-03-10")).toEqual(
        expect.arrayContaining(["1Std 20Min", "10Std", "11Std 20Min"])
      );
      // Once in the row, and again in the average nap time tile above it.
      expect(screen.getAllByText("1Std 20Min").length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByText(/\d+h( \d+m)?$/)).toBeNull();
    });

    it("counts naps with the baby's nap continuation time", () => {
      renderOverview({ napContinuationMinutes: 5 });

      expect(rowTexts("2026-03-10")[4]).toBe("2");
    });

    it.each([
      [7, 7, false],
      [14, 14, true],
      [30, 30, true],
    ] as const)(
      "keeps a seven-row box at %i days with %i rows",
      (period, rowCount, scrolls) => {
        renderOverview({ period });
        const box = screen.getByTestId("daily-overview-rows");

        expect(screen.getAllByTestId(/^daily-overview-row-/)).toHaveLength(rowCount);
        expect(box.props.scrollEnabled).toBe(scrolls);
        expect(box.props.nestedScrollEnabled).toBe(true);
        expect(box.props.style).toEqual(expect.objectContaining({ height: 7 * 53 }));
        expect(
          screen.getByTestId("daily-overview-row-2026-03-10").props.style
        ).toEqual(expect.objectContaining({ height: 53 }));
        expect(isLastCard()).toBe(true);
      }
    );

    it("sits below the nap schedule card when there is one", () => {
      const scheduleSleeps = [8, 9, 10].map((day) =>
        makeSleep(`nap-${day}`, localISO(2026, 3, day, 9), localISO(2026, 3, day, 10))
      );
      renderOverview({ sleeps: scheduleSleeps });

      expect(screen.getByText("sleepPatterns.napSchedule")).toBeTruthy();
      expect(isLastCard()).toBe(true);
    });

    it("is still the last card without a nap schedule card", () => {
      renderOverview();

      expect(screen.queryByText("sleepPatterns.napSchedule")).toBeNull();
      expect(isLastCard()).toBe(true);
    });

    it("shows zero rows when only today has sleep", () => {
      renderOverview({
        sleeps: [makeSleep("today", localISO(2026, 3, 11, 8), localISO(2026, 3, 11, 9))],
      });

      const rows = screen.getAllByTestId(/^daily-overview-row-/);
      expect(rows).toHaveLength(7);
      for (const row of rows) {
        expect(
          within(row).getAllByText(/.*/).slice(2).map((node) => node.props.children)
        ).toEqual(["0m", "0m", "0", "0m"]);
      }
    });

    it("keeps all five columns, night sleep included, for a baby under three months", () => {
      renderOverview({ isNewborn: true });
      const card = within(screen.getByTestId("daily-overview-card"));

      expect(screen.queryByText("sleepPatterns.avgNightSleep")).toBeNull();
      expect(card.getByText("sleepPatterns.nightSleep")).toBeTruthy();
      expect(rowTexts("2026-03-10")).toEqual(["Tue", "Mar 10", "1h 20m", "10h", "1", "11h 20m"]);
    });
  });
});
