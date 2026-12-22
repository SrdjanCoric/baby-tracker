import { describe, it, expect } from "vitest";
import {
  median,
  getMorningThreshold,
  resolveMorningSleep,
  classifyNewMorningSleep,
  classifyImportedMorningSleep,
  findPendingMorningConfirmations,
  decideLogPastSleep,
  getMorningWindow,
  processSleepData,
  computeSleepModel,
  getQualifyingDayCount,
  predictNextSleep,
  detectBedtimeDrift,
  isDriftDismissed,
  detectMorningDrift,
  getAgeFallbackModel,
  groupSleepsByDay,
  ProcessedSleep,
} from "../sleepPredictions";
import { StoredSleepEntry } from "../../services/sleep-storage";

function makeSleep(
  startedAt: string,
  endedAt: string,
  overrides?: Partial<StoredSleepEntry>
): StoredSleepEntry {
  return {
    id: `sleep-${startedAt}`,
    babyId: "baby1",
    type: "nap",
    startedAt,
    endedAt,
    durationSeconds: (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000,
    notes: "",
    createdAt: startedAt,
    updatedAt: startedAt,
    ...overrides,
  };
}

function ld(y: number, m: number, d: number, h: number, min: number = 0, sec: number = 0): Date {
  return new Date(y, m - 1, d, h, min, sec, 0);
}

function ps(start: Date, end: Date): ProcessedSleep {
  return {
    startedAt: start,
    endedAt: end,
    durationMinutes: (end.getTime() - start.getTime()) / (1000 * 60),
  };
}

describe("median", () => {
  it("returns 0 for empty array", () => {
    expect(median([])).toBe(0);
  });

  it("returns single value for array of 1", () => {
    expect(median([42])).toBe(42);
  });

  it("returns middle value for odd count", () => {
    expect(median([1, 3, 5])).toBe(3);
  });

  it("returns average of two middle values for even count", () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it("handles unsorted input", () => {
    expect(median([5, 1, 3])).toBe(3);
  });

  it("handles duplicate values", () => {
    expect(median([5, 5, 5, 1, 1])).toBe(5);
  });
});

describe("getMorningThreshold", () => {
  it("returns dayStartHour - 3h3m", () => {
    const result = getMorningThreshold(8);
    expect(result).toBeCloseTo(4.95, 1);
  });

  it("returns correct threshold for 7:00 AM", () => {
    const result = getMorningThreshold(7);
    expect(result).toBeCloseTo(3.95, 1);
  });

  it("returns correct threshold for 6:00 AM", () => {
    const result = getMorningThreshold(6);
    expect(result).toBeCloseTo(2.95, 1);
  });
});

describe("resolveMorningSleep", () => {
  it("uses the first early-window sleep as continuation despite its stored type", () => {
    const now = ld(2026, 7, 25, 11, 0);
    const sleeps = [
      makeSleep(
        ld(2026, 7, 24, 21, 0).toISOString(),
        ld(2026, 7, 25, 5, 53).toISOString(),
        { type: "night" }
      ),
      makeSleep(
        ld(2026, 7, 25, 7, 5).toISOString(),
        ld(2026, 7, 25, 10, 30).toISOString(),
        { type: "nap" }
      ),
    ];

    const result = resolveMorningSleep(sleeps, 9, now);

    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 10, 30));
    expect(result.continuation).toBe(sleeps[1]);
    expect(result.overnightSleep).toBeNull();
  });

  it("uses a completed overnight sleep that crosses the morning anchor", () => {
    const sleep = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 6, 15).toISOString(),
      { type: "night" }
    );

    const result = resolveMorningSleep([sleep], 9, ld(2026, 7, 25, 8, 0));

    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 6, 15));
    expect(result.overnightSleep).toBe(sleep);
  });

  it("requires confirmation when a pre-day-start sleep follows a qualifying wake after the continuation allowance", () => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const ambiguous = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 30).toISOString(),
        ld(2026, 7, 25, 9, 35).toISOString(),
        { type: "nap" }
      ),
      morningClassificationVersion: 1,
    };

    const result = resolveMorningSleep(
      [overnight, ambiguous],
      9,
      ld(2026, 7, 25, 10, 0),
      25
    );

    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 7, 0));
    expect(result.pendingConfirmations).toEqual([ambiguous]);
    expect(result.hasUnresolvedMorning).toBe(true);
  });

  it("treats a sleep starting exactly at the continuation allowance as automatic night continuation", () => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const continuation = {
      ...makeSleep(
        ld(2026, 7, 25, 7, 25).toISOString(),
        ld(2026, 7, 25, 8, 0).toISOString(),
        { type: "night" }
      ),
      morningClassificationVersion: 1,
      morningClassification: "automatic" as const,
    };

    const result = resolveMorningSleep(
      [overnight, continuation],
      9,
      ld(2026, 7, 25, 10, 0),
      25
    );

    expect(result.pendingConfirmations).toEqual([]);
    expect(result.continuations).toEqual([continuation]);
    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 8, 0));
  });

  it("treats a confirmed first nap as final for that morning", () => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const firstNap = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 0).toISOString(),
        ld(2026, 7, 25, 8, 20).toISOString(),
        { type: "nap" }
      ),
      morningClassificationVersion: 1,
      morningClassification: "confirmed_first_nap" as const,
    };
    const laterEarlySleep = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 50).toISOString(),
        ld(2026, 7, 25, 9, 20).toISOString(),
        { type: "nap" }
      ),
      morningClassificationVersion: 1,
    };

    const result = resolveMorningSleep(
      [overnight, firstNap, laterEarlySleep],
      10,
      ld(2026, 7, 25, 11, 0),
      25
    );

    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 7, 0));
    expect(result.pendingConfirmations).toEqual([]);
    expect(result.continuations).toEqual([]);
  });

  it("permits another confirmation after Back to sleep and a later gap above the allowance", () => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const resumedNight = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 0).toISOString(),
        ld(2026, 7, 25, 8, 20).toISOString(),
        { type: "night" }
      ),
      morningClassificationVersion: 1,
      morningClassification: "confirmed_night_continuation" as const,
    };
    const later = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 46).toISOString(),
        ld(2026, 7, 25, 9, 20).toISOString(),
        { type: "nap" }
      ),
      morningClassificationVersion: 1,
      morningClassification: "unresolved" as const,
    };

    const result = resolveMorningSleep(
      [later, overnight, resumedNight],
      10,
      ld(2026, 7, 25, 11, 0),
      25
    );

    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 8, 20));
    expect(result.pendingConfirmations).toEqual([later]);
  });

  it("does not qualify sessions with future timestamps", () => {
    const futureContinuation = makeSleep(
      ld(2026, 7, 25, 7, 0).toISOString(),
      ld(2026, 7, 25, 10, 30).toISOString(),
      { type: "nap" }
    );

    const result = resolveMorningSleep(
      [futureContinuation],
      9,
      ld(2026, 7, 25, 8, 0)
    );

    expect(result.continuation).toBeNull();
    expect(result.morningWakeTime).toBeNull();
  });

  it("reports the first early-window continuation as active", () => {
    const activeContinuation = {
      ...makeSleep(
        ld(2026, 7, 25, 5, 57).toISOString(),
        ld(2026, 7, 25, 6, 30).toISOString(),
        { type: "nap" }
      ),
      endedAt: undefined,
    };

    const result = resolveMorningSleep(
      [activeContinuation],
      9,
      ld(2026, 7, 25, 6, 0)
    );

    expect(result.continuation).toBe(activeContinuation);
    expect(result.isContinuationActive).toBe(true);
    expect(result.morningWakeTime).toBeNull();
  });

  it("ignores an early-window sleep that is not subsequent to overnight wake", () => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const overlapping = makeSleep(
      ld(2026, 7, 25, 6, 30).toISOString(),
      ld(2026, 7, 25, 6, 50).toISOString(),
      { type: "nap" }
    );

    const result = resolveMorningSleep(
      [overlapping, overnight],
      9,
      ld(2026, 7, 25, 10, 0)
    );

    expect(result.continuation).toBeNull();
    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 7, 0));
  });

  it("uses only the first sleep starting in the early window as continuation", () => {
    const first = makeSleep(
      ld(2026, 7, 25, 6, 15).toISOString(),
      ld(2026, 7, 25, 6, 45).toISOString(),
      { type: "nap" }
    );
    const second = makeSleep(
      ld(2026, 7, 25, 7, 30).toISOString(),
      ld(2026, 7, 25, 8, 15).toISOString(),
      { type: "night" }
    );

    const result = resolveMorningSleep(
      [second, first],
      9,
      ld(2026, 7, 25, 10, 0)
    );

    expect(result.continuation).toBe(first);
    expect(result.morningWakeTime).toEqual(ld(2026, 7, 25, 6, 45));
  });

  it("does not treat a sleep starting exactly at day start as continuation", () => {
    const dayStartSleep = makeSleep(
      ld(2026, 7, 25, 9, 0).toISOString(),
      ld(2026, 7, 25, 12, 0).toISOString(),
      { type: "night" }
    );

    const result = resolveMorningSleep(
      [dayStartSleep],
      9,
      ld(2026, 7, 25, 13, 0)
    );

    expect(result.continuation).toBeNull();
    expect(result.morningWakeTime).toBeNull();
  });

  it("ignores stale prior-day and same-evening sessions", () => {
    const stale = makeSleep(
      ld(2026, 7, 23, 21, 0).toISOString(),
      ld(2026, 7, 24, 6, 30).toISOString(),
      { type: "night" }
    );
    const sameEvening = makeSleep(
      ld(2026, 7, 25, 20, 0).toISOString(),
      ld(2026, 7, 25, 22, 0).toISOString(),
      { type: "night" }
    );

    const result = resolveMorningSleep(
      [stale, sameEvening],
      9,
      ld(2026, 7, 25, 23, 0)
    );

    expect(result.overnightSleep).toBeNull();
    expect(result.continuation).toBeNull();
    expect(result.morningWakeTime).toBeNull();
  });
});

describe("classifyNewMorningSleep", () => {
  it.each([
    ["15-minute gap", 7, 15, 30, "automatic"],
    ["exact 25-minute gap", 7, 25, 30, "automatic"],
    ["gap just above 25 minutes", 7, 26, 30, "unresolved"],
    ["short ambiguous sleep", 8, 30, 10, "unresolved"],
    ["long ambiguous sleep", 8, 30, 65, "unresolved"],
    ["08:59 start", 8, 59, 20, "unresolved"],
    ["09:00 start", 9, 0, 20, "automatic"],
  ] as const)("classifies %s without using duration as a proxy", (
    _name,
    hour,
    minute,
    durationMinutes,
    expected
  ) => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const startedAt = ld(2026, 7, 25, hour, minute);
    const endedAt = new Date(startedAt.getTime() + durationMinutes * 60 * 1000);

    expect(classifyNewMorningSleep(
      [overnight],
      { startedAt, endedAt },
      9,
      25,
      new Date(Math.max(endedAt.getTime(), ld(2026, 7, 25, 10, 0).getTime()))
    )).toBe(expected);
  });

  it.each([
    ["Asia/Tokyo", 9],
    ["America/Phoenix", -7],
  ] as const)("reads the morning in the sleep's own time zone (%s)", (
    timeZone,
    offsetHours
  ) => {
    const at = (day: number, hour: number, minute = 0) =>
      new Date(Date.UTC(2024, 2, day, hour - offsetHours, minute));
    const overnight = makeSleep(
      at(11, 20).toISOString(),
      at(12, 4).toISOString(),
      { type: "night" }
    );
    const candidate = { startedAt: at(12, 5), endedAt: at(12, 5, 20) };

    expect(classifyNewMorningSleep(
      [overnight],
      candidate,
      6,
      25,
      candidate.endedAt,
      timeZone
    )).toBe("unresolved");
    expect(classifyNewMorningSleep(
      [overnight],
      candidate,
      6,
      25,
      candidate.endedAt,
      "invalid/zone"
    )).toBe(classifyNewMorningSleep(
      [overnight],
      candidate,
      6,
      25,
      candidate.endedAt
    ));
  });

  it("marks an ambiguous new sleep unresolved after it has started", () => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const candidate = {
      startedAt: ld(2026, 7, 25, 8, 30),
      endedAt: null,
    };

    expect(classifyNewMorningSleep(
      [overnight],
      candidate,
      9,
      25,
      ld(2026, 7, 25, 8, 31)
    )).toBe("unresolved");
  });
});

describe("classifyImportedMorningSleep", () => {
  const overnightUntil = (hour: number, minute = 0) =>
    makeSleep(
      ld(2026, 7, 24, 20, 0).toISOString(),
      ld(2026, 7, 25, hour, minute).toISOString(),
      { type: "night" }
    );
  const classify = (
    sleeps: StoredSleepEntry[],
    start: [number, number],
    end: [number, number],
    dayStartHour: number,
    firstWakeWindowMinutes?: number
  ) =>
    classifyImportedMorningSleep(
      sleeps,
      {
        startedAt: ld(2026, 7, 25, ...start),
        endedAt: ld(2026, 7, 25, ...end),
      },
      { dayStartHour, continuationAllowanceMinutes: 25, firstWakeWindowMinutes }
    );

  it.each([
    ["a sleep after waking before 05:00, however long awake", 3, 0, [4, 40], [7, 0], 6, 30, "confirmed_night_continuation"],
    ["a short waking from 05:00 under the 90-minute minimum", 5, 0, [5, 40], [7, 0], 6, 30, "confirmed_night_continuation"],
    ["a waking longer than the minimum and the age window", 5, 0, [6, 40], [7, 30], 8, 60, "confirmed_first_nap"],
    ["a waking within a longer age window", 5, 0, [6, 40], [7, 30], 8, 150, "confirmed_night_continuation"],
    ["a waking within the minimum without a birth date", 5, 0, [6, 20], [7, 30], 8, undefined, "confirmed_night_continuation"],
    ["a waking past the minimum without a birth date", 5, 0, [6, 40], [7, 30], 8, undefined, "confirmed_first_nap"],
    ["a sleep inside the continuation allowance", 5, 30, [5, 40], [7, 0], 6, 30, "confirmed_night_continuation"],
    ["a short waking from 08:00 as the first nap", 8, 0, [8, 30], [9, 30], 9, 150, "confirmed_first_nap"],
  ] as const)("settles %s", (
    _name,
    wakeHour,
    wakeMinute,
    start,
    end,
    dayStartHour,
    firstWakeWindowMinutes,
    expected
  ) => {
    expect(classify(
      [overnightUntil(wakeHour, wakeMinute)],
      [...start],
      [...end],
      dayStartHour,
      firstWakeWindowMinutes
    )).toBe(expected);
  });

  it("leaves sleeps outside the morning window unlabelled", () => {
    expect(classify([overnightUntil(5, 0)], [13, 0], [14, 0], 6, 60)).toBeNull();
    expect(classifyImportedMorningSleep(
      [],
      {
        startedAt: ld(2026, 7, 24, 20, 0),
        endedAt: ld(2026, 7, 25, 5, 0),
      },
      { dayStartHour: 6, continuationAllowanceMinutes: 25 }
    )).toBeNull();
  });

  it("reads the 05:00 waking in the sleep's own time zone", () => {
    const at = (day: number, hour: number, minute = 0) =>
      new Date(Date.UTC(2024, 2, day, hour - 9, minute));
    const overnight = makeSleep(
      at(11, 20).toISOString(),
      at(12, 4, 30).toISOString(),
      { type: "night" }
    );
    expect(classifyImportedMorningSleep(
      [overnight],
      { startedAt: at(12, 6, 10), endedAt: at(12, 7, 30) },
      {
        dayStartHour: 7,
        continuationAllowanceMinutes: 25,
        firstWakeWindowMinutes: 30,
        timeZone: "Asia/Tokyo",
      }
    )).toBe("confirmed_night_continuation");
  });
});

describe("findPendingMorningConfirmations", () => {
  it("derives a prompt for a post-migration old-client insert without prompting for legacy history", () => {
    const overnight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const legacy = makeSleep(
      ld(2026, 7, 25, 7, 30).toISOString(),
      ld(2026, 7, 25, 7, 50).toISOString(),
      { type: "nap" }
    );
    const oldClientInsert = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 30).toISOString(),
        ld(2026, 7, 25, 9, 35).toISOString(),
        { type: "night" }
      ),
      morningClassificationVersion: 1,
      morningClassification: null,
    };

    expect(findPendingMorningConfirmations(
      [oldClientInsert, legacy, overnight],
      10,
      25,
      ld(2026, 7, 25, 12, 0)
    )).toEqual([oldClientInsert]);
  });

  it("removes a pending question when its source wake or pending sleep is deleted", () => {
    const overnight = {
      ...makeSleep(
        ld(2026, 7, 24, 21, 0).toISOString(),
        ld(2026, 7, 25, 7, 0).toISOString(),
        { type: "night" }
      ),
      deleted: true,
    };
    const pending = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 30).toISOString(),
        ld(2026, 7, 25, 9, 35).toISOString(),
        { type: "nap" }
      ),
      morningClassificationVersion: 1,
      morningClassification: "unresolved" as const,
    };

    expect(findPendingMorningConfirmations(
      [overnight, pending],
      10,
      25,
      ld(2026, 7, 25, 12, 0)
    )).toEqual([]);
    expect(findPendingMorningConfirmations(
      [{ ...overnight, deleted: false }, { ...pending, deleted: true }],
      10,
      25,
      ld(2026, 7, 25, 12, 0)
    )).toEqual([]);
  });

  it("keeps unanswered mornings pending after midnight and orders them chronologically", () => {
    const later = {
      ...makeSleep(
        ld(2026, 7, 26, 8, 20).toISOString(),
        ld(2026, 7, 26, 8, 50).toISOString(),
        { type: "nap" }
      ),
      morningClassification: "unresolved" as const,
      morningClassificationVersion: 1,
    };
    const earlier = {
      ...makeSleep(
        ld(2026, 7, 25, 8, 30).toISOString(),
        ld(2026, 7, 25, 9, 35).toISOString(),
        { type: "nap" }
      ),
      morningClassification: "unresolved" as const,
      morningClassificationVersion: 1,
    };

    const firstOvernight = makeSleep(
      ld(2026, 7, 24, 21, 0).toISOString(),
      ld(2026, 7, 25, 7, 0).toISOString(),
      { type: "night" }
    );
    const secondOvernight = makeSleep(
      ld(2026, 7, 25, 21, 0).toISOString(),
      ld(2026, 7, 26, 7, 0).toISOString(),
      { type: "night" }
    );

    expect(findPendingMorningConfirmations(
      [later, secondOvernight, earlier, firstOvernight],
      10,
      25,
      ld(2026, 7, 27, 12, 0)
    )).toEqual([earlier, later]);
  });
});

describe("processSleepData", () => {
  it("merges two sleeps with < 15min gap", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T10:30:00"),
      makeSleep("2026-04-20T10:40:00", "2026-04-20T11:10:00"),
    ];

    const result = processSleepData(sleeps);
    expect(result).toHaveLength(1);
    expect(result[0].startedAt).toEqual(new Date("2026-04-20T10:00:00"));
    expect(result[0].endedAt).toEqual(new Date("2026-04-20T11:10:00"));
  });

  it("merges two sleeps with a gap exactly equal to the 25-minute continuation allowance", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T10:30:00"),
      makeSleep("2026-04-20T10:55:00", "2026-04-20T11:25:00"),
    ];

    const result = processSleepData(sleeps);
    expect(result).toHaveLength(1);
    expect(result[0].endedAt).toEqual(new Date("2026-04-20T11:25:00"));
  });

  it("counts partially overlapping sleeps as their interval union", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T11:00:00"),
      makeSleep("2026-04-20T10:30:00", "2026-04-20T12:00:00"),
    ];

    const result = processSleepData(sleeps);

    expect(result).toHaveLength(1);
    expect(result[0].startedAt).toEqual(new Date("2026-04-20T10:00:00"));
    expect(result[0].endedAt).toEqual(new Date("2026-04-20T12:00:00"));
    expect(result[0].durationMinutes).toBe(120);
  });

  it("does not shorten a containing sleep when a contained sleep ends earlier", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T12:00:00"),
      makeSleep("2026-04-20T10:30:00", "2026-04-20T11:00:00"),
    ];

    const result = processSleepData(sleeps);

    expect(result).toHaveLength(1);
    expect(result[0].startedAt).toEqual(new Date("2026-04-20T10:00:00"));
    expect(result[0].endedAt).toEqual(new Date("2026-04-20T12:00:00"));
    expect(result[0].durationMinutes).toBe(120);
  });

  it("drops sleep < 15min after merging", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T10:10:00"),
    ];

    const result = processSleepData(sleeps);
    expect(result).toHaveLength(0);
  });

  it("keeps sleep >= 15min after merging", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T10:20:00"),
    ];

    const result = processSleepData(sleeps);
    expect(result).toHaveLength(1);
  });

  it("chain-merges three sleeps with < 15min gaps", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T10:20:00"),
      makeSleep("2026-04-20T10:30:00", "2026-04-20T10:50:00"),
      makeSleep("2026-04-20T10:55:00", "2026-04-20T11:15:00"),
    ];

    const result = processSleepData(sleeps);
    expect(result).toHaveLength(1);
    expect(result[0].startedAt).toEqual(new Date("2026-04-20T10:00:00"));
    expect(result[0].endedAt).toEqual(new Date("2026-04-20T11:15:00"));
  });

  it("ignores sleeps without endedAt", () => {
    const sleeps = [
      makeSleep("2026-04-20T10:00:00", "2026-04-20T10:30:00"),
      { ...makeSleep("2026-04-20T11:00:00", "2026-04-20T11:30:00"), endedAt: undefined },
    ];

    const result = processSleepData(sleeps);
    expect(result).toHaveLength(1);
  });

  it("sorts sleeps by start time before processing", () => {
    const sleeps = [
      makeSleep("2026-04-20T11:00:00", "2026-04-20T11:30:00"),
      makeSleep("2026-04-20T10:00:00", "2026-04-20T10:30:00"),
    ];

    const result = processSleepData(sleeps);
    expect(result[0].startedAt).toEqual(new Date("2026-04-20T10:00:00"));
    expect(result[1].startedAt).toEqual(new Date("2026-04-20T11:00:00"));
  });
});

describe("groupSleepsByDay", () => {
  it("uses fragmented early sleep as continuation and excludes it from the nap list", () => {
    const continuation = ps(
      ld(2026, 7, 25, 7, 5),
      ld(2026, 7, 25, 10, 30)
    );
    const firstNap = ps(
      ld(2026, 7, 25, 12, 30),
      ld(2026, 7, 25, 13, 15)
    );

    const days = groupSleepsByDay([
      ps(ld(2026, 7, 24, 21, 0), ld(2026, 7, 25, 5, 53)),
      continuation,
      firstNap,
    ], 9, 19);
    const july25 = days.find((day) => day.date === "2026-07-25");

    expect(july25?.morningWakeTime).toEqual(ld(2026, 7, 25, 10, 30));
    expect(july25?.naps).toEqual([firstNap]);
  });

  it("counts a confirmed first nap while preserving the preceding overnight wake", () => {
    const overnight = {
      ...ps(ld(2026, 7, 24, 21, 0), ld(2026, 7, 25, 7, 0)),
      morningClassificationVersion: 1,
      morningClassification: "automatic" as const,
    };
    const firstNap = {
      ...ps(ld(2026, 7, 25, 8, 30), ld(2026, 7, 25, 9, 35)),
      morningClassificationVersion: 1,
      morningClassification: "confirmed_first_nap" as const,
    };

    const july25 = groupSleepsByDay([overnight, firstNap], 9, 19)
      .find((day) => day.date === "2026-07-25");

    expect(july25?.morningWakeTime).toEqual(ld(2026, 7, 25, 7, 0));
    expect(july25?.naps).toEqual([firstNap]);
  });

  it("excludes every confirmed night continuation before counting the first nap", () => {
    const firstContinuation = {
      ...ps(ld(2026, 7, 25, 7, 45), ld(2026, 7, 25, 8, 0)),
      morningClassificationVersion: 1,
      morningClassification: "confirmed_night_continuation" as const,
    };
    const secondContinuation = {
      ...ps(ld(2026, 7, 25, 8, 30), ld(2026, 7, 25, 8, 45)),
      morningClassificationVersion: 1,
      morningClassification: "confirmed_night_continuation" as const,
    };
    const firstNap = {
      ...ps(ld(2026, 7, 25, 10, 0), ld(2026, 7, 25, 10, 45)),
      morningClassificationVersion: 1,
      morningClassification: "confirmed_first_nap" as const,
    };

    const july25 = groupSleepsByDay([
      ps(ld(2026, 7, 24, 21, 0), ld(2026, 7, 25, 7, 0)),
      firstContinuation,
      secondContinuation,
      firstNap,
    ], 10, 19).find((day) => day.date === "2026-07-25");

    expect(july25?.morningWakeTime).toEqual(ld(2026, 7, 25, 8, 45));
    expect(july25?.naps).toEqual([firstNap]);
  });

  it("keeps a long sleep starting at day start as a nap instead of replacing morning wake", () => {
    const morningSleep = ps(
      ld(2026, 7, 24, 21, 0),
      ld(2026, 7, 25, 6, 15)
    );
    const longDaytimeNap = ps(
      ld(2026, 7, 25, 9, 0),
      ld(2026, 7, 25, 12, 30)
    );
    const afternoonNap = ps(
      ld(2026, 7, 25, 15, 0),
      ld(2026, 7, 25, 15, 45)
    );

    const days = groupSleepsByDay(
      [morningSleep, longDaytimeNap, afternoonNap],
      9,
      19
    );
    const july25 = days.find((day) => day.date === "2026-07-25");

    expect(july25?.morningWakeTime).toEqual(ld(2026, 7, 25, 6, 15));
    expect(july25?.naps).toEqual([longDaytimeNap, afternoonNap]);
  });

  it("groups naps between dayStartHour and dayEndHour", () => {
    const sleeps = [
      ps(ld(2026, 4, 19, 21, 0), ld(2026, 4, 20, 7, 0)),
      ps(ld(2026, 4, 20, 8, 30), ld(2026, 4, 20, 9, 15)),
      ps(ld(2026, 4, 20, 10, 30), ld(2026, 4, 20, 11, 15)),
      ps(ld(2026, 4, 20, 19, 30), ld(2026, 4, 21, 6, 30)),
    ];

    const days = groupSleepsByDay(sleeps, 7, 19);
    const apr20 = days.find((d) => d.date === "2026-04-20");
    expect(apr20).toBeDefined();
    expect(apr20!.naps).toHaveLength(2);
    expect(apr20!.morningWakeTime).toEqual(ld(2026, 4, 20, 7, 0));
    expect(apr20!.bedtime).toEqual(ld(2026, 4, 20, 19, 30));
  });

  it("handles nap starting before morningWakeTime", () => {
    const sleeps = [
      ps(ld(2026, 4, 19, 21, 0), ld(2026, 4, 20, 7, 0)),
      ps(ld(2026, 4, 20, 6, 30), ld(2026, 4, 20, 6, 50)),
      ps(ld(2026, 4, 20, 8, 30), ld(2026, 4, 20, 9, 15)),
      ps(ld(2026, 4, 20, 10, 30), ld(2026, 4, 20, 11, 15)),
      ps(ld(2026, 4, 20, 19, 30), ld(2026, 4, 21, 6, 30)),
    ];

    const days = groupSleepsByDay(sleeps, 7, 19);
    const apr20 = days.find((d) => d.date === "2026-04-20");
    expect(apr20).toBeDefined();
    expect(apr20!.naps).toHaveLength(2);
    expect(apr20!.naps[0].startedAt).toEqual(ld(2026, 4, 20, 8, 30));
  });

  it("handles sleep spanning midnight", () => {
    const sleeps = [
      ps(ld(2026, 4, 19, 20, 0), ld(2026, 4, 20, 7, 0)),
      ps(ld(2026, 4, 20, 9, 0), ld(2026, 4, 20, 10, 0)),
      ps(ld(2026, 4, 20, 12, 0), ld(2026, 4, 20, 13, 0)),
      ps(ld(2026, 4, 20, 20, 30), ld(2026, 4, 21, 6, 45)),
    ];

    const days = groupSleepsByDay(sleeps, 7, 19);
    const apr20 = days.find((d) => d.date === "2026-04-20");
    expect(apr20).toBeDefined();
    expect(apr20!.morningWakeTime).toEqual(ld(2026, 4, 20, 7, 0));
    expect(apr20!.naps).toHaveLength(2);
    expect(apr20!.bedtime).toEqual(ld(2026, 4, 20, 20, 30));

    const apr21 = days.find((d) => d.date === "2026-04-21");
    expect(apr21).toBeUndefined();
  });

  it("excludes day with no naps", () => {
    const sleeps = [
      ps(ld(2026, 4, 19, 21, 0), ld(2026, 4, 20, 7, 0)),
      ps(ld(2026, 4, 20, 20, 0), ld(2026, 4, 21, 7, 0)),
    ];

    const days = groupSleepsByDay(sleeps, 7, 19);
    const apr20 = days.find((d) => d.date === "2026-04-20");
    expect(apr20).toBeUndefined();
  });

  it("excludes sleeps starting after dayEndHour from naps", () => {
    const sleeps = [
      ps(ld(2026, 4, 19, 21, 0), ld(2026, 4, 20, 7, 0)),
      ps(ld(2026, 4, 20, 8, 30), ld(2026, 4, 20, 9, 15)),
      ps(ld(2026, 4, 20, 10, 30), ld(2026, 4, 20, 11, 15)),
      ps(ld(2026, 4, 20, 19, 30), ld(2026, 4, 20, 20, 0)),
    ];

    const days = groupSleepsByDay(sleeps, 7, 19);
    const apr20 = days.find((d) => d.date === "2026-04-20");
    expect(apr20!.naps).toHaveLength(2);
  });
});

describe("computeSleepModel", () => {
  // 5 days: 3 days of 3-nap, 2 days of 4-nap.
  // All naps are 45m except Nap 3 on 4-nap days (40m).
  // All bedtimes are after dayEndHour (19:xx).
  function buildMultiDaySleeps(): ProcessedSleep[] {
    const sleeps: ProcessedSleep[] = [];

    // Day 1 (Apr 21): 3-nap day. Night ends 7:00
    sleeps.push(ps(ld(2026, 4, 20, 20, 0), ld(2026, 4, 21, 7, 0)));
    sleeps.push(ps(ld(2026, 4, 21, 8, 30), ld(2026, 4, 21, 9, 15)));     // WW0=90m, dur=45m
    sleeps.push(ps(ld(2026, 4, 21, 10, 30), ld(2026, 4, 21, 11, 15)));   // WW1=75m, dur=45m
    sleeps.push(ps(ld(2026, 4, 21, 13, 15), ld(2026, 4, 21, 14, 0)));    // WW2/pen=120m, dur=45m
    sleeps.push(ps(ld(2026, 4, 21, 19, 30), ld(2026, 4, 22, 6, 45)));    // Bed WW=330m

    // Day 2 (Apr 22): 3-nap day. Night ends 6:45
    sleeps.push(ps(ld(2026, 4, 22, 8, 20), ld(2026, 4, 22, 9, 5)));      // WW0=95m, dur=45m
    sleeps.push(ps(ld(2026, 4, 22, 10, 20), ld(2026, 4, 22, 11, 5)));    // WW1=75m, dur=45m
    sleeps.push(ps(ld(2026, 4, 22, 12, 55), ld(2026, 4, 22, 13, 40)));   // WW2/pen=110m, dur=45m
    sleeps.push(ps(ld(2026, 4, 22, 19, 0), ld(2026, 4, 23, 7, 0)));      // Bed WW=320m

    // Day 3 (Apr 23): 4-nap day. Night ends 7:00
    sleeps.push(ps(ld(2026, 4, 23, 8, 25), ld(2026, 4, 23, 9, 10)));     // WW0=85m, dur=45m
    sleeps.push(ps(ld(2026, 4, 23, 10, 25), ld(2026, 4, 23, 11, 10)));   // WW1=75m, dur=45m
    sleeps.push(ps(ld(2026, 4, 23, 12, 10), ld(2026, 4, 23, 12, 50)));   // WW2=60m, dur=40m
    sleeps.push(ps(ld(2026, 4, 23, 14, 50), ld(2026, 4, 23, 15, 35)));   // WW3/pen=120m, dur=45m
    sleeps.push(ps(ld(2026, 4, 23, 19, 30), ld(2026, 4, 24, 7, 0)));     // Bed WW=235m

    // Day 4 (Apr 24): 4-nap day. Night ends 7:00
    sleeps.push(ps(ld(2026, 4, 24, 8, 30), ld(2026, 4, 24, 9, 15)));     // WW0=90m, dur=45m
    sleeps.push(ps(ld(2026, 4, 24, 10, 30), ld(2026, 4, 24, 11, 15)));   // WW1=75m, dur=45m
    sleeps.push(ps(ld(2026, 4, 24, 12, 15), ld(2026, 4, 24, 12, 55)));   // WW2=60m, dur=40m
    sleeps.push(ps(ld(2026, 4, 24, 14, 45), ld(2026, 4, 24, 15, 30)));   // WW3/pen=110m, dur=45m
    sleeps.push(ps(ld(2026, 4, 24, 19, 15), ld(2026, 4, 25, 7, 0)));     // Bed WW=225m

    // Day 5 (Apr 25): 3-nap day. Night ends 7:00
    sleeps.push(ps(ld(2026, 4, 25, 8, 30), ld(2026, 4, 25, 9, 15)));     // WW0=90m, dur=45m
    sleeps.push(ps(ld(2026, 4, 25, 10, 30), ld(2026, 4, 25, 11, 15)));   // WW1=75m, dur=45m
    sleeps.push(ps(ld(2026, 4, 25, 13, 15), ld(2026, 4, 25, 14, 0)));    // WW2/pen=120m, dur=45m
    sleeps.push(ps(ld(2026, 4, 25, 19, 30), ld(2026, 4, 26, 7, 0)));     // Bed WW=330m

    return sleeps;
  }

  it("builds a model from multi-day data with exact values", () => {
    const sleeps = buildMultiDaySleeps();
    const model = computeSleepModel(sleeps, 7, 19)!;

    expect(model).not.toBeNull();
    expect(model.primaryNapCount).toBe(3);
    expect(model.napCountDistribution).toEqual({ 3: 3, 4: 2 });
    expect(model.secondaryNapCount).toBeNull();

    // WW0: [90,95,85,90,90] → sorted [85,90,90,90,95] → median=90
    expect(model.startRelativeWakeWindows["0"]).toBe(90);
    // WW1: [75,75,75,75,75] → all 75, median=75
    expect(model.startRelativeWakeWindows["1"]).toBe(75);
    // WW2: start-relative pool — only 4-nap days contribute (3-nap days have penultimate at pos 2)
    // values: [60, 60] → median=60
    expect(model.startRelativeWakeWindows["2"]).toBe(60);

    // Penultimate: [120 (d1), 110 (d2), 120 (d3), 110 (d4), 120 (d5)] → sorted [110,110,120,120,120] → median=120
    expect(model.penultimateWakeWindow).toBe(120);

    // Bedtime: [330, 320, 235, 225, 330] → sorted [225,235,320,330,330] → median=320
    expect(model.bedtimeWakeWindow).toBe(320);

    // Nap durations: 13 naps of 45m + 2 naps of 40m = [40,40,45,45,...] → median=45
    expect(model.medianNapDuration).toBe(45);
  });

  it("returns null for empty data", () => {
    expect(computeSleepModel([], 7, 19)).toBeNull();
  });

  it("no secondary when second-most has only 1 day", () => {
    const sleeps: ProcessedSleep[] = [];
    for (let d = 0; d < 4; d++) {
      const day = 21 + d;
      sleeps.push(ps(ld(2026, 4, day - 1, 20, 0), ld(2026, 4, day, 7, 0)));
      sleeps.push(ps(ld(2026, 4, day, 8, 30), ld(2026, 4, day, 9, 15)));
      sleeps.push(ps(ld(2026, 4, day, 10, 30), ld(2026, 4, day, 11, 15)));
      sleeps.push(ps(ld(2026, 4, day, 13, 15), ld(2026, 4, day, 14, 0)));
      sleeps.push(ps(ld(2026, 4, day, 19, 30), ld(2026, 4, day + 1, 7, 0)));
    }
    sleeps.push(ps(ld(2026, 4, 25, 8, 30), ld(2026, 4, 25, 9, 10)));
    sleeps.push(ps(ld(2026, 4, 25, 10, 30), ld(2026, 4, 25, 11, 10)));
    sleeps.push(ps(ld(2026, 4, 25, 12, 20), ld(2026, 4, 25, 13, 0)));
    sleeps.push(ps(ld(2026, 4, 25, 14, 50), ld(2026, 4, 25, 15, 35)));
    sleeps.push(ps(ld(2026, 4, 25, 19, 30), ld(2026, 4, 26, 7, 0)));

    const model = computeSleepModel(sleeps, 7, 19)!;
    expect(model.secondaryNapCount).toBeNull();
  });

  it("no secondary when all days have the same count", () => {
    const sleeps: ProcessedSleep[] = [];
    for (let d = 0; d < 5; d++) {
      const day = 21 + d;
      sleeps.push(ps(ld(2026, 4, day - 1, 20, 0), ld(2026, 4, day, 7, 0)));
      sleeps.push(ps(ld(2026, 4, day, 8, 30), ld(2026, 4, day, 9, 15)));
      sleeps.push(ps(ld(2026, 4, day, 10, 30), ld(2026, 4, day, 11, 15)));
      sleeps.push(ps(ld(2026, 4, day, 13, 15), ld(2026, 4, day, 14, 0)));
      sleeps.push(ps(ld(2026, 4, day, 19, 30), ld(2026, 4, day + 1, 7, 0)));
    }
    const model = computeSleepModel(sleeps, 7, 19)!;
    expect(model.secondaryNapCount).toBeNull();
  });

  it("falls back to 120 when bedtime data is missing for all days", () => {
    const sleeps: ProcessedSleep[] = [];
    for (let d = 0; d < 5; d++) {
      const day = 21 + d;
      sleeps.push(ps(ld(2026, 4, day, 5, 0), ld(2026, 4, day, 7, 0)));
      sleeps.push(ps(ld(2026, 4, day, 8, 30), ld(2026, 4, day, 9, 15)));
      sleeps.push(ps(ld(2026, 4, day, 10, 30), ld(2026, 4, day, 11, 15)));
      sleeps.push(ps(ld(2026, 4, day, 13, 15), ld(2026, 4, day, 14, 0)));
    }
    const model = computeSleepModel(sleeps, 7, 19)!;
    expect(model).not.toBeNull();
    expect(model.bedtimeWakeWindow).toBe(120);
  });

  it("routes WW0 to penultimate pool for 1-nap days", () => {
    const sleeps: ProcessedSleep[] = [];
    sleeps.push(ps(ld(2026, 4, 20, 20, 0), ld(2026, 4, 21, 7, 0)));
    for (let d = 0; d < 5; d++) {
      const day = 21 + d;
      sleeps.push(ps(ld(2026, 4, day, 10, 0), ld(2026, 4, day, 11, 30)));
      sleeps.push(ps(ld(2026, 4, day, 19, 30), ld(2026, 4, day + 1, 7, 0)));
    }
    const model = computeSleepModel(sleeps, 7, 19, 14)!;
    expect(model).not.toBeNull();
    expect(model.penultimateWakeWindow).toBe(180);
    expect(Object.keys(model.startRelativeWakeWindows)).toHaveLength(0);
  });

  it("uses 1+ nap threshold for babies 13+ months", () => {
    const sleeps: ProcessedSleep[] = [];
    // 3 days with only 1 nap each
    for (let d = 0; d < 3; d++) {
      const day = 21 + d;
      sleeps.push(ps(ld(2026, 4, day - 1, 20, 0), ld(2026, 4, day, 7, 0)));
      sleeps.push(ps(ld(2026, 4, day, 10, 0), ld(2026, 4, day, 11, 30)));
    }
    // Without age param: 1-nap days don't qualify (need 2+)
    expect(computeSleepModel(sleeps, 7, 19)).toBeNull();
    // With 13+ months: 1-nap days qualify
    const model = computeSleepModel(sleeps, 7, 19, 14);
    expect(model).not.toBeNull();
    expect(model!.primaryNapCount).toBe(1);
  });
});

describe("predictNextSleep", () => {
  const baseModel = {
    primaryNapCount: 4,
    secondaryNapCount: 5 as number | null,
    startRelativeWakeWindows: { "0": 87, "1": 79, "2": 61, "3": 86 },
    penultimateWakeWindow: 110,
    bedtimeWakeWindow: 146,
    medianNapDuration: 45,
    napCountDistribution: { 4: 3, 5: 2, 3: 1, 6: 1 },
  };

  it("uses start-relative for positions 0 through K-2", () => {
    const result = predictNextSleep(baseModel, 4, 0, ld(2026, 4, 27, 7, 0), 21);
    expect(result!.type).toBe("nap");
    expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 8, 27));
  });

  it("uses penultimate for position K-1", () => {
    const result = predictNextSleep(baseModel, 4, 3, ld(2026, 4, 27, 14, 0), 21);
    expect(result!.type).toBe("nap");
    expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 15, 50));
  });

  it("predicts bedtime after all naps done when extra nap would start too close to dayEnd", () => {
    // 4 naps done, wake at 18:00, dayEnd 19:00.
    // candidateBedtime = 18:00 + 146m (bedtimeWW) = 20:26
    // isInBedtimeZone(20:26, 19:00) → true (past anchor) → returns bedtime
    // capBedtime(20:26, 19:00) → capped at 19:45 (anchor + 45min)
    const result = predictNextSleep(baseModel, 4, 4, ld(2026, 4, 27, 18, 0), 19);
    expect(result!.type).toBe("bedtime");
    expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 19, 45));
  });

  it("adds extra nap when gap to bedtime is very large", () => {
    // 4 naps done, wake at 13:00, dayEnd 21:00. Gap=480m.
    // medianWW = median([87,79,61,86]) = (79+86)/2 = 82.5
    // min(medianNap(45),30)=30. bedtimeWW(146)+30+82.5=258.5 < 480 → extra nap
    // No startRelativeWW[4], fallback to medianWW=82.5 → 13:00 + 82.5m = 14:22:30
    const result = predictNextSleep(baseModel, 4, 4, ld(2026, 4, 27, 13, 0), 21);
    expect(result!.type).toBe("nap");
    const expectedMs = ld(2026, 4, 27, 13, 0).getTime() + 82.5 * 60 * 1000;
    expect(result!.predictedTime).toEqual(new Date(expectedMs));
  });

  it("adds bridge nap when gap to bedtime is moderately large", () => {
    // 4 naps done, wake at 15:00, dayEnd 19:30. Gap=270m.
    // medianWW = 82.5. min(45,30)=30. bedtimeWW(146)+30+82.5=258.5 < 270 → nap
    // No startRelativeWW[4], fallback to medianWW=82.5 → 15:00 + 82.5m = 16:22:30
    const result = predictNextSleep(baseModel, 4, 4, ld(2026, 4, 27, 15, 0), 19.5);
    expect(result!.type).toBe("nap");
    const expectedMs = ld(2026, 4, 27, 15, 0).getTime() + 82.5 * 60 * 1000;
    expect(result!.predictedTime).toEqual(new Date(expectedMs));
  });

  it("WW[0] repeats until first nap completes", () => {
    const r1 = predictNextSleep(baseModel, 4, 0, ld(2026, 4, 27, 5, 0), 21);
    const r2 = predictNextSleep(baseModel, 4, 0, ld(2026, 4, 27, 7, 45), 21);
    expect(r1!.predictedTime).toEqual(ld(2026, 4, 27, 6, 27));
    expect(r2!.predictedTime).toEqual(ld(2026, 4, 27, 9, 12));
  });

  it("uses shortest wake window when waking before dayStart", () => {
    // Wake at 5:00 AM, dayStart=7, shortest WW = min(87,79,61,86) = 61m
    const result = predictNextSleep(baseModel, 4, 0, ld(2026, 4, 27, 5, 0), 21, 7);
    expect(result!.type).toBe("nap");
    expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 6, 1));
  });

  it.each([
    ["no other waits", {}],
    ["waits from days with more naps", { "0": 150 }],
  ])("keeps a one-nap baby's usual wait when waking before dayStart: %s", (_, startRelativeWakeWindows) => {
    const oneNap = { ...baseModel, startRelativeWakeWindows, penultimateWakeWindow: 330 };
    const result = predictNextSleep(oneNap, 1, 0, ld(2026, 4, 27, 6, 40), 21, 7);
    expect(result).toEqual({ type: "nap", predictedTime: ld(2026, 4, 27, 12, 10) });
  });

  it("uses normal WW[0] when waking after dayStart", () => {
    // Wake at 7:30 AM, dayStart=7 → normal position 0 = 87m
    const result = predictNextSleep(baseModel, 4, 0, ld(2026, 4, 27, 7, 30), 21, 7);
    expect(result!.type).toBe("nap");
    expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 8, 57));
  });

  it("exceeded nap count → bedtime prediction when gap is small", () => {
    // 5 naps done on a 4-nap day, wake at 17:00, dayEnd 19:00. Gap=120m.
    // bedtimeWW(146)+30+medianWW(~83)=259 > 120 → no extra nap → bedtime
    const result = predictNextSleep(baseModel, 4, 5, ld(2026, 4, 27, 17, 0), 19);
    expect(result!.type).toBe("bedtime");
    // bedtime = 17:00 + 146m = 19:26
    expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 19, 26));
  });

  it("uses fallback when position has no start-relative samples", () => {
    const modelMissing = { ...baseModel, startRelativeWakeWindows: { "0": 87, "1": 79 } };
    const result = predictNextSleep(modelMissing, 4, 2, ld(2026, 4, 27, 12, 0), 21);
    expect(result!.type).toBe("nap");
    const expectedTime = new Date(ld(2026, 4, 27, 12, 0).getTime() + 83 * 60 * 1000);
    expect(result!.predictedTime).toEqual(expectedTime);
  });

  it("drops nap via medianNapDuration check when nap doesn't fit", () => {
    // Wake at 17:30, dayEnd 19. WW[0]=87m → nap at 18:57.
    // medianNap(45) + 18:57 = 19:42, + bedtimeWW(146m) = way past 19:00.
    // bridge(30) + 18:57 = 19:27, + bedtimeWW = also past. → drop nap.
    const result = predictNextSleep(baseModel, 4, 0, ld(2026, 4, 27, 17, 30), 19);
    expect(result!.type).toBe("bedtime");
  });

  it("keeps nap when medianNapDuration fits even if tight", () => {
    // Model with short medianNapDuration and bedtimeWW
    const tightModel = {
      ...baseModel,
      startRelativeWakeWindows: { "0": 60 },
      bedtimeWakeWindow: 60,
      medianNapDuration: 30,
    };
    // Wake at 16:00, dayEnd 19. WW[0]=60m → nap at 17:00.
    // medianNap(30) = 17:30, + bedtimeWW(60) = 18:30 ≤ 19:00 → fits!
    const result = predictNextSleep(tightModel, 2, 0, ld(2026, 4, 27, 16, 0), 19);
    expect(result!.type).toBe("nap");
  });

  it("uses 5-nap schedule with penultimate at position K-1", () => {
    // Position 3 (K-2 for 5-nap): start-relative[3] = 86m
    const r3 = predictNextSleep(baseModel, 5, 3, ld(2026, 4, 27, 13, 0), 23);
    expect(r3!.type).toBe("nap");
    expect(r3!.predictedTime).toEqual(ld(2026, 4, 27, 14, 26));

    // Position 4 (K-1 for 5-nap): penultimate = 110m
    const r4 = predictNextSleep(baseModel, 5, 4, ld(2026, 4, 27, 15, 0), 23);
    expect(r4!.type).toBe("nap");
    expect(r4!.predictedTime).toEqual(ld(2026, 4, 27, 16, 50));
  });

  it("classifies prediction after dayEndHour as bedtime when medianBedtimeStart is later", () => {
    const lateModel = {
      ...baseModel,
      medianBedtimeStart: 23.25,
      bedtimeWakeWindow: 120,
    };
    // Wake at 20:40, all 3 naps done, dayEndHour=22
    // candidateBedtime = 20:40 + 120m = 22:40 (after dayEnd 22:00)
    // Without fix: 22:40 is 35min before anchor 23:15 → outside 30min zone → "nap"
    // With fix: dayEnd(22:00) is 75min from anchor(23:15) ≤ 90 → 22:40 >= 22:00 → "bedtime"
    const result = predictNextSleep(lateModel, 3, 3, ld(2026, 5, 8, 20, 40), 22);
    expect(result!.type).toBe("bedtime");
  });

  it("still classifies as nap when prediction is before dayEndHour and outside bedtime zone", () => {
    const lateModel = {
      ...baseModel,
      medianBedtimeStart: 23.25,
    };
    // Wake at 13:00, 0 naps done, dayEnd=22
    // WW[0]=87m → nap at 14:27, well before dayEnd and anchor
    const result = predictNextSleep(lateModel, 4, 0, ld(2026, 5, 8, 13, 0), 22);
    expect(result!.type).toBe("nap");
  });

  it("does not use dayEndHour anchor when it is more than 90 min from medianBedtimeStart", () => {
    const veryLateModel = {
      ...baseModel,
      medianBedtimeStart: 24.5,
      bedtimeWakeWindow: 120,
      startRelativeWakeWindows: { "0": 60 },
    };
    // Wake at 20:00, all naps done, dayEnd=22, medianBedtime=00:30
    // candidateBedtime = 20:00 + 120m = 22:00
    // dayEnd(22:00) is 150min from anchor(00:30) > 90 → dayEnd check inactive
    // 22:00 is 150min before anchor → outside 30min zone → "nap"
    const result = predictNextSleep(veryLateModel, 3, 3, ld(2026, 5, 8, 20, 0), 22);
    expect(result!.type).toBe("nap");
  });

  describe("bedtime cap (anchor + 45 min)", () => {
    it("caps bedtime prediction that exceeds anchor + 45 min", () => {
      // 4 naps done, wake at 18:00, dayEnd=19 (anchor=19:00)
      // bedtimeWW=146 → 18:00 + 146 = 20:26, cap = 19:45
      const result = predictNextSleep(baseModel, 4, 4, ld(2026, 4, 27, 18, 0), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 19, 45));
    });

    it("does not cap bedtime prediction within anchor + 45 min", () => {
      // 4 naps done, wake at 18:30, dayEnd=21 (anchor=21:00)
      // bedtimeWW=146 → 18:30 + 146 = 20:56, cap = 21:45. 20:56 < 21:45 → no cap
      const result = predictNextSleep(baseModel, 4, 4, ld(2026, 4, 27, 18, 30), 21);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 20, 56));
    });

    it("caps using medianBedtimeStart when set", () => {
      const modelWithMedian = { ...baseModel, medianBedtimeStart: 20.5, bedtimeWakeWindow: 180 };
      // 4 naps done, wake at 18:00, anchor=20:30
      // bedtimeWW=180 → 18:00 + 180 = 21:00, cap = 20:30 + 45 = 21:15. 21:00 < 21:15 → no cap
      const result = predictNextSleep(modelWithMedian, 4, 4, ld(2026, 4, 27, 18, 0), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 21, 0));
    });

    it("caps using dayEndHour when medianBedtimeStart is null", () => {
      const modelNullMedian = { ...baseModel, medianBedtimeStart: null, bedtimeWakeWindow: 180 };
      // anchor = dayEndHour = 19, cap = 19:45
      // 4 naps done, wake 17:00, bedtimeWW=180 → 20:00, capped to 19:45
      const result = predictNextSleep(modelNullMedian, 4, 4, ld(2026, 4, 27, 17, 0), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 19, 45));
    });

    it("does not cap prediction exactly at anchor + 45 min", () => {
      // anchor=19:00, cap=19:45. Prediction exactly 19:45 → not capped (<=)
      const modelExact = { ...baseModel, bedtimeWakeWindow: 105 };
      // wake 18:00, 18:00 + 105 = 19:45 exactly
      const result = predictNextSleep(modelExact, 4, 4, ld(2026, 4, 27, 18, 0), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 19, 45));
    });
  });

  describe("bedtime fits check (skip remaining naps)", () => {
    it("predicts bedtime when bedtimeWW lands in bedtime zone even with naps remaining", () => {
      // 5-nap schedule, completed 3. Wake at 18:30, dayEnd=19 (anchor=19:00)
      // candidateBedtime = 18:30 + 146 = 20:56 → past anchor → in zone
      // capBedtime(20:56, 19:00) = 19:45
      const result = predictNextSleep(baseModel, 5, 3, ld(2026, 4, 27, 18, 30), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 19, 45));
    });

    it("predicts nap normally when bedtimeWW does not land in bedtime zone", () => {
      // 5-nap schedule, completed 1. Wake at 10:00, dayEnd=21 (anchor=21:00)
      // candidateBedtime = 10:00 + 146 = 12:26 → 514 min before anchor → not in zone
      // normal WW[1]=79 → nap at 11:19
      const result = predictNextSleep(baseModel, 5, 1, ld(2026, 4, 27, 10, 0), 21);
      expect(result!.type).toBe("nap");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 11, 19));
    });

    it("does not trigger bedtime when candidateBedtime is exactly 30 min before anchor", () => {
      // minutesBefore = 30, condition is < 30 → NOT in zone → predict nap
      const modelExact = { ...baseModel, bedtimeWakeWindow: 90 };
      // wake at 17:30, dayEnd=19 (anchor=19:00). 17:30 + 90 = 19:00. minutesBefore = 0 < 30 → in zone
      // Actually that's 0 min before, which IS in zone. Let me adjust:
      // wake at 17:00, bedtimeWW=90. 17:00 + 90 = 18:30. anchor=19:00. minutesBefore = 30. NOT < 30 → nap
      const result = predictNextSleep(modelExact, 4, 2, ld(2026, 4, 27, 17, 0), 19);
      expect(result!.type).toBe("nap");
    });

    it("triggers bedtime when candidateBedtime is 29 min before anchor", () => {
      const modelExact = { ...baseModel, bedtimeWakeWindow: 91 };
      // wake at 17:00, dayEnd=19 (anchor=19:00). 17:00 + 91 = 18:31. minutesBefore = 29 < 30 → in zone
      const result = predictNextSleep(modelExact, 4, 2, ld(2026, 4, 27, 17, 0), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 18, 31));
    });

    it("predicts bedtime with medianBedtimeStart set", () => {
      const modelWithMedian = { ...baseModel, medianBedtimeStart: 20.5, bedtimeWakeWindow: 146 };
      // 4-nap schedule, completed 2. Wake at 18:15, anchor=20:30
      // candidateBedtime = 18:15 + 146 = 20:41. minutesBefore = -11 < 30 → in zone
      // cap = 20:30 + 45 = 21:15. 20:41 < 21:15 → no cap
      const result = predictNextSleep(modelWithMedian, 4, 2, ld(2026, 4, 27, 18, 15), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 20, 41));
    });

    it("still routes through predictAfterAllNaps when all naps are done", () => {
      // 4 naps done → goes to predictAfterAllNaps, not the bedtime-fits check
      const result = predictNextSleep(baseModel, 4, 4, ld(2026, 4, 27, 17, 0), 19);
      expect(result!.type).toBe("bedtime");
    });
  });

  describe("short nap handling", () => {
    it("predicts bedtime from previous proper nap when short nap < 20 min", () => {
      // Need Change 1 to NOT fire, but Change 2 to fire.
      // This requires: lastWakeTime + bedtimeWW outside zone, but properWake + bedtimeWW in zone.
      // Use a short bedtimeWW where short nap is recent (so WW from it misses zone),
      // but proper nap was long enough ago that its WW reaches zone.
      // When both short-nap and regular candidates land in the bedtime zone,
      // the algorithm picks the one closer to the anchor (median bedtime).
      const model4 = { ...baseModel, medianBedtimeStart: 22.0, bedtimeWakeWindow: 185 };
      // Real-world: proper nap ended 19:09, short nap (10 min) ended 21:02, dayEnd=22
      // Both candidates computed:
      // - From short nap: 21:02 + 185 = 00:07 → in zone → cap(00:07, 22:00) = 22:45
      // - From proper nap: 19:09 + 185 = 22:14 → in zone, gap=72min ≥ 45 → cap(22:14, 22:00) = 22:14
      // Proper nap preferred (more accurate), returns 22:14
      const result = predictNextSleep(
        model4, 5, 4, ld(2026, 5, 11, 21, 2), 22,
        undefined, undefined, 10, ld(2026, 5, 11, 19, 9)
      );
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 5, 11, 22, 14));
    });

    it("falls through to normal flow when previousProperWakeTime is not provided", () => {
      const result = predictNextSleep(
        baseModel, 4, 1, ld(2026, 4, 27, 10, 0), 21,
        undefined, undefined, 10, undefined
      );
      expect(result!.type).toBe("nap");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 11, 19));
    });

    it("falls through when both changes miss bedtime zone (mid-day)", () => {
      const result = predictNextSleep(
        baseModel, 4, 2, ld(2026, 4, 27, 12, 0), 21,
        undefined, undefined, 10, ld(2026, 4, 27, 10, 0)
      );
      expect(result!.type).toBe("nap");
    });

    it("does not apply short nap logic when duration is exactly 20 min", () => {
      // 20 min is NOT < 20, so short nap handling is skipped.
      // Change 1 still fires since wake 19:00 + bedtimeWW lands in zone.
      const modelWithMedian = { ...baseModel, medianBedtimeStart: 20.25, bedtimeWakeWindow: 180 };
      const result = predictNextSleep(
        modelWithMedian, 4, 3, ld(2026, 4, 27, 19, 0), 19,
        undefined, undefined, 20, ld(2026, 4, 27, 17, 0)
      );
      expect(result!.type).toBe("bedtime");
    });

    it("short nap mid-day falls through to normal nap prediction", () => {
      // 19 min nap mid-day. Change 1: 10:00 + 146 = 12:26. anchor=21:00. Not in zone.
      // Change 2: 8:00 + 146 = 10:26. Not in zone. Falls to normal nap.
      const result = predictNextSleep(
        { ...baseModel, medianBedtimeStart: null },
        4, 1, ld(2026, 4, 27, 10, 0), 21,
        undefined, undefined, 19, ld(2026, 4, 27, 8, 0)
      );
      expect(result!.type).toBe("nap");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 11, 19));
    });

    it("works with backward compatibility when new params are omitted", () => {
      const result = predictNextSleep(baseModel, 4, 1, ld(2026, 4, 27, 10, 0), 21);
      expect(result!.type).toBe("nap");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 11, 19));
    });
  });

  describe("integration: all changes together", () => {
    it("short nap near bedtime: proper nap preferred over capped short nap", () => {
      // Real-world: baby took 4 naps, 10-min catnap at 20:52, proper nap ended 19:09
      const realModel = {
        ...baseModel,
        medianBedtimeStart: 22.5,
        bedtimeWakeWindow: 185,
        penultimateWakeWindow: 124,
      };
      // Both candidates:
      // - From short nap: 21:02 + 185 = 00:07 → in zone → cap = 23:15
      // - From proper nap: 19:09 + 185 = 22:14 → in zone, gap=72min ≥ 45 → 22:14 (under cap 23:15)
      // Proper nap preferred: 22:14
      const result = predictNextSleep(
        realModel, 5, 4, ld(2026, 5, 11, 21, 2), 22,
        undefined, undefined, 10, ld(2026, 5, 11, 19, 9)
      );
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 5, 11, 22, 14));
    });

    it("bedtime fits check skips nap, prediction under cap", () => {
      const model = {
        ...baseModel,
        medianBedtimeStart: 20.0,
        bedtimeWakeWindow: 200,
      };
      // Change 1: 17:00 + 200 = 20:20. anchor=20:00. minutesBefore=-20 < 30 → in zone
      // cap = 20:45. 20:20 < 20:45 → no cap. Returns 20:20.
      const result = predictNextSleep(model, 4, 2, ld(2026, 4, 27, 17, 0), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 20, 20));
    });

    it("bedtime fits check skips nap, prediction exceeds cap", () => {
      const model = {
        ...baseModel,
        medianBedtimeStart: 20.0,
        bedtimeWakeWindow: 250,
      };
      // Change 1: 17:00 + 250 = 21:10. anchor=20:00. In zone. cap(21:10, 20:00) = 20:45
      const result = predictNextSleep(model, 4, 2, ld(2026, 4, 27, 17, 0), 19);
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 20, 45));
    });

    it("normal flow unaffected when bedtime does not fit and no short nap", () => {
      const result = predictNextSleep(baseModel, 4, 1, ld(2026, 4, 27, 10, 0), 21);
      expect(result!.type).toBe("nap");
      expect(result!.predictedTime).toEqual(ld(2026, 4, 27, 11, 19));
    });

    it("proper nap preferred over capped short nap result", () => {
      const model = {
        ...baseModel,
        medianBedtimeStart: 22.0,
        bedtimeWakeWindow: 185,
      };
      // Both candidates:
      // - From short nap: 21:00 + 185 = 00:05 → in zone → cap = 22:45
      // - From proper nap: 19:00 + 185 = 22:05 → in zone, gap=65min ≥ 45 → 22:05 (under cap)
      // Proper nap preferred: 22:05
      const result = predictNextSleep(
        model, 5, 4, ld(2026, 5, 11, 21, 0), 22,
        undefined, undefined, 10, ld(2026, 5, 11, 19, 0)
      );
      expect(result!.type).toBe("bedtime");
      expect(result!.predictedTime).toEqual(ld(2026, 5, 11, 22, 5));
    });
  });
});

describe("getQualifyingDayCount", () => {
  function buildDaysWithNapCounts(napCounts: number[]): ProcessedSleep[] {
    const sleeps: ProcessedSleep[] = [];
    for (let d = 0; d < napCounts.length; d++) {
      const day = 21 + d;
      sleeps.push(ps(ld(2026, 4, day - 1, 20, 0), ld(2026, 4, day, 7, 0)));
      for (let n = 0; n < napCounts[d]; n++) {
        sleeps.push(ps(ld(2026, 4, day, 8 + n * 2, 0), ld(2026, 4, day, 8 + n * 2, 45)));
      }
    }
    return sleeps;
  }

  it("counts days with 2+ naps", () => {
    expect(getQualifyingDayCount(buildDaysWithNapCounts([3, 2, 1, 0, 4]), 7, 19, 2)).toBe(3);
  });

  it("counts days with 1+ naps when baby is 13+ months", () => {
    expect(getQualifyingDayCount(buildDaysWithNapCounts([3, 2, 1, 0, 4]), 7, 19, 13)).toBe(4);
  });

  it("day with 0 naps never qualifies", () => {
    expect(getQualifyingDayCount(buildDaysWithNapCounts([0, 0, 0]), 7, 19, 2)).toBe(0);
  });
});

describe("detectBedtimeDrift", () => {
  function buildDaysWithBedtimes(bedtimeHours: number[], startDay: number = 21): ProcessedSleep[] {
    const sleeps: ProcessedSleep[] = [];
    sleeps.push(ps(ld(2026, 4, startDay - 1, 20, 0), ld(2026, 4, startDay, 7, 0)));
    for (let d = 0; d < bedtimeHours.length; d++) {
      const day = startDay + d;
      sleeps.push(ps(ld(2026, 4, day, 8, 30), ld(2026, 4, day, 9, 15)));
      sleeps.push(ps(ld(2026, 4, day, 10, 30), ld(2026, 4, day, 11, 15)));
      sleeps.push(ps(ld(2026, 4, day, 13, 0), ld(2026, 4, day, 13, 45)));
      const btH = Math.floor(bedtimeHours[d]);
      const btM = Math.round((bedtimeHours[d] - btH) * 60);
      sleeps.push(ps(ld(2026, 4, day, btH, btM), ld(2026, 4, day + 1, 7, 0)));
    }
    return sleeps;
  }

  it("detects drift after 5 consecutive days 1+ hour early", () => {
    const sleeps = buildDaysWithBedtimes([18, 18, 18, 18, 18]);
    const result = detectBedtimeDrift(sleeps, 7, 20);
    expect(result).not.toBeNull();
    expect(result!.type).toBe("bedtime");
    expect(result!.suggestedHour).toBe(18);
    expect(result!.currentHour).toBe(20);
  });

  it("counts bedtimes after midnight as late ones when finding the usual bedtime", () => {
    const night = (day: number, hour: number, minutes: number): ProcessedSleep => {
      const startedAt = new Date(2026, 5, day);
      startedAt.setMinutes(Math.round(hour * 60));
      return {
        startedAt,
        endedAt: new Date(startedAt.getTime() + minutes * 60_000),
        durationMinutes: minutes,
        type: "night",
      } as ProcessedSleep;
    };
    const suggest = (bedtimes: number[]) => {
      const sleeps = [night(0, 22, 540)];
      bedtimes.forEach((bedtime, index) => sleeps.push(
        night(index + 1, 11, 60),
        night(index + 1, 15, 60),
        night(index + 1, bedtime, Math.round((31 - bedtime) * 60))
      ));
      return detectBedtimeDrift(sleeps, 7, 20)?.suggestedHour;
    };
    expect(suggest([22.4, 22.4, 23.9, 24.1, 24.2])).toBe(23);
    expect(suggest([22.4, 23.9, 24.1, 24.2, 24.3])).toBeUndefined();
  });

  it("no drift when bedtimes are close to dayEndHour", () => {
    expect(detectBedtimeDrift(buildDaysWithBedtimes([18.5, 18.5, 18.5, 18.5, 18.5]), 7, 19)).toBeNull();
  });

  it("detects drift for later bedtimes (1+ hour after dayEnd)", () => {
    const result = detectBedtimeDrift(buildDaysWithBedtimes([20.5, 20.5, 20.5, 20.5, 20.5]), 7, 19);
    expect(result).not.toBeNull();
    expect(result!.type).toBe("bedtime");
    expect(result!.suggestedHour).toBe(21);
    expect(result!.currentHour).toBe(19);
  });

  it("no drift for later bedtimes within 1 hour of dayEnd", () => {
    expect(detectBedtimeDrift(buildDaysWithBedtimes([19.5, 19.5, 19.5, 19.5, 19.5]), 7, 19)).toBeNull();
  });

  it("no drift with fewer than 5 days", () => {
    expect(detectBedtimeDrift(buildDaysWithBedtimes([17, 17, 17, 17]), 7, 20)).toBeNull();
  });

  it("uses last sleep >2h per day regardless of dayEndHour", () => {
    const result = detectBedtimeDrift(buildDaysWithBedtimes([17, 17, 17, 17, 17]), 7, 19);
    expect(result).not.toBeNull();
    expect(result!.suggestedHour).toBe(17);
  });

  it("requires 5 consecutive days — gaps break detection", () => {
    // Days 21,22,23, skip 24, 25,26 — last 5 dates are 21,22,23,25,26 (not consecutive)
    const sleeps = [
      ...buildDaysWithBedtimes([17, 17, 17], 21),
      ...buildDaysWithBedtimes([17, 17], 25),
    ];
    const result = detectBedtimeDrift(sleeps, 7, 20);
    expect(result).toBeNull();
  });

  it("picks latest long sleep when multiple >2h sleeps exist per day", () => {
    const sleeps: ProcessedSleep[] = [];
    sleeps.push(ps(ld(2026, 4, 20, 20, 0), ld(2026, 4, 21, 7, 0)));
    for (let d = 0; d < 5; d++) {
      const day = 21 + d;
      sleeps.push(ps(ld(2026, 4, day, 8, 30), ld(2026, 4, day, 9, 15)));
      sleeps.push(ps(ld(2026, 4, day, 10, 30), ld(2026, 4, day, 11, 15)));
      // Long nap at 13:00 (3h) — >2h but not bedtime
      sleeps.push(ps(ld(2026, 4, day, 13, 0), ld(2026, 4, day, 16, 0)));
      // Actual bedtime at 18:00
      sleeps.push(ps(ld(2026, 4, day, 18, 0), ld(2026, 4, day + 1, 7, 0)));
    }
    const result = detectBedtimeDrift(sleeps, 7, 20);
    // Latest long sleep is at 18:00 (not 13:00). 20-18=2 ≥ 1 → drift detected
    expect(result).not.toBeNull();
    expect(result!.suggestedHour).toBe(18);
  });

  it.each([
    [20.25, 20],
    [20.49, 20],
    [20.5, 21],
    [20.75, 21],
    [23.25, 23],
    [23.5, 23],
    [23.8, 23],
  ])("suggests a whole hour for a usual bedtime of %s", (bedtime, suggestedHour) => {
    const result = detectBedtimeDrift(buildDaysWithBedtimes(Array(5).fill(bedtime)), 7, 19);
    expect(result).toMatchObject({ type: "bedtime", suggestedHour, currentHour: 19 });
    expect(result!.exactHour).toBeCloseTo(bedtime, 1);
  });

  it.each([24, 24.5, 28.5])("never suggests a bedtime after midnight (%s)", (bedtime) => {
    expect(detectBedtimeDrift(buildDaysWithBedtimes(Array(5).fill(bedtime)), 7, 21)).toBeNull();
  });

  it("never suggests 01:30, even when the day starts at 00:00", () => {
    const sleeps = [21, 22, 23, 24, 25, 26].flatMap((day) => [
      ps(ld(2026, 4, day, 1, 30), ld(2026, 4, day, 9, 0)),
      ps(ld(2026, 4, day, 12, 0), ld(2026, 4, day, 13, 0)),
      ps(ld(2026, 4, day, 22, 40), ld(2026, 4, day, 23, 50)),
    ]);
    expect(detectBedtimeDrift(sleeps, 0, 21)).toBeNull();
  });

  it("never suggests a bedtime at or before the day start", () => {
    const sleeps = buildDaysWithBedtimes(Array(5).fill(18));
    expect(detectBedtimeDrift(sleeps, 7, 20)?.suggestedHour).toBe(18);
    expect(detectBedtimeDrift(sleeps, 18, 20)).toBeNull();
  });

  it.each([17.5, 18, 20, 20.5, 21.5, 22.99, 23.5, 23.95])(
    "says nothing more once the suggestion for %s is accepted",
    (bedtime) => {
      const sleeps = buildDaysWithBedtimes(Array(5).fill(bedtime));
      const accepted = detectBedtimeDrift(sleeps, 7, 19)!.suggestedHour;
      expect(detectBedtimeDrift(sleeps, 7, accepted)).toBeNull();
    }
  );
});

describe("detectMorningDrift", () => {
  function buildMorningHistory(
    wakeHours: number[],
    naplessIndices: number[] = [],
    firstNapGapMinutes: number = 180
  ): ProcessedSleep[] {
    const sleeps: ProcessedSleep[] = [];

    wakeHours.forEach((wakeHour, index) => {
      const day = 21 + index;
      const wakeTime = ld(
        2026,
        4,
        day,
        Math.floor(wakeHour),
        Math.round((wakeHour % 1) * 60)
      );
      sleeps.push(ps(ld(2026, 4, day - 1, 20, 0), wakeTime));

      if (naplessIndices.includes(index)) return;

      const firstNapStart = new Date(
        wakeTime.getTime() + firstNapGapMinutes * 60 * 1000
      );
      const firstNapEnd = new Date(firstNapStart.getTime() + 60 * 60 * 1000);
      sleeps.push(ps(firstNapStart, firstNapEnd));

      const secondNapStart = new Date(firstNapEnd.getTime() + 150 * 60 * 1000);
      sleeps.push(ps(secondNapStart, new Date(secondNapStart.getTime() + 45 * 60 * 1000)));
    });

    return sleeps;
  }

  it("suggests the median final wake when five of the last seven mornings qualify", () => {
    const result = detectMorningDrift(
      buildMorningHistory([6, 6.5, 7, 6.5, 6, 8.5, 8.5]),
      9,
      19,
      ld(2025, 2, 1, 0),
      ld(2026, 4, 28, 0)
    );

    expect(result).toEqual({
      type: "morning",
      suggestedHour: 7,
      exactHour: 6.5,
      currentHour: 9,
    });
  });

  it.each([
    [6.25, 6],
    [6.5, 7],
    [6.75, 7],
    [7.9, 8],
  ])("suggests a whole hour for a usual wake of %s, once", (wake, suggestedHour) => {
    const detect = (dayStartHour: number) =>
      detectMorningDrift(
        buildMorningHistory(Array(7).fill(wake)),
        dayStartHour,
        19,
        ld(2025, 2, 1, 0),
        ld(2026, 4, 28, 0)
      );
    expect(detect(9)).toMatchObject({ type: "morning", suggestedHour, currentHour: 9 });
    expect(detect(suggestedHour)).toBeNull();
  });

  it("never suggests a day start at or after the day end", () => {
    const history = buildMorningHistory(Array(7).fill(6.5));
    expect(
      detectMorningDrift(history, 9, 7, ld(2025, 2, 1, 0), ld(2026, 4, 28, 0))
    ).toBeNull();
  });

  it("does not pull an older qualifying morning into a sparse seven-morning history", () => {
    const result = detectMorningDrift(
      buildMorningHistory([6, 6, 6, 6, 6, 6, 8.5, 8.5], [5]),
      9,
      19,
      ld(2025, 2, 1, 0),
      ld(2026, 4, 29, 0)
    );

    expect(result).toBeNull();
  });

  it("allows the first nap to begin fifteen minutes before the age-based window", () => {
    const result = detectMorningDrift(
      buildMorningHistory([6.5, 6.5, 6.5, 6.5, 6.5], [], 165),
      9,
      19,
      ld(2025, 2, 1, 0),
      ld(2026, 4, 26, 0)
    );

    expect(result?.suggestedHour).toBe(7);
  });

  it("does not count an early wake followed by resumed night sleep", () => {
    const sleeps = buildMorningHistory([6, 6, 6, 6, 6, 6, 6]);
    for (let index = 0; index < 7; index++) {
      const day = 21 + index;
      sleeps.push(ps(ld(2026, 4, day, 7, 0), ld(2026, 4, day, 8, 30)));
    }

    const result = detectMorningDrift(
      sleeps,
      9,
      19,
      ld(2025, 2, 1, 0),
      ld(2026, 4, 28, 0)
    );

    expect(result).toBeNull();
  });

  it("does not suggest drift after a one-off early morning", () => {
    const result = detectMorningDrift(
      buildMorningHistory([6.5, 8.5, 8.5, 8.5, 8.5, 8.5, 8.5]),
      9,
      19,
      ld(2025, 2, 1, 0),
      ld(2026, 4, 28, 0)
    );

    expect(result).toBeNull();
  });

  it("ignores later naps and bedtime when validating morning drift", () => {
    const baseline = buildMorningHistory([6.5, 6.5, 6.5, 6.5, 6.5]);
    const changedLaterSleep = baseline.map((sleep, index) => {
      if (index % 3 === 0) {
        return ps(
          new Date(sleep.startedAt.getTime() - 120 * 60 * 1000),
          sleep.endedAt
        );
      }
      if (index % 3 === 2) {
        return ps(
          new Date(sleep.startedAt.getTime() + 90 * 60 * 1000),
          new Date(sleep.endedAt.getTime() + 90 * 60 * 1000)
        );
      }
      return sleep;
    });
    const args = [
      9,
      19,
      ld(2025, 2, 1, 0),
      ld(2026, 4, 26, 0),
    ] as const;

    expect(detectMorningDrift(changedLaterSleep, ...args)).toEqual(
      detectMorningDrift(baseline, ...args)
    );
  });

  it("rejects a first nap that is too early for the baby's age group", () => {
    const result = detectMorningDrift(
      buildMorningHistory([6.5, 6.5, 6.5, 6.5, 6.5], [], 180),
      9,
      19,
      ld(2024, 4, 1, 0),
      ld(2026, 4, 26, 0)
    );

    expect(result).toBeNull();
  });
});

describe("isDriftDismissed", () => {
  const bedtime = (exactHour: number) => ({
    type: "bedtime" as const,
    suggestedHour: Math.min(Math.round(exactHour), 23),
    exactHour,
    currentHour: 19,
  });

  it.each([
    // [stored by the app, usual bedtime now, still dismissed]
    [20.5, 20.3, true],
    [20.5, 20.5, true],
    [20.5, 20.7, true],
    [20.5, 21.6, false],
    [20.5, 19.4, false],
    [23.5, 23.6, true],
    [21, 21.2, true],
    [21, 22, false],
    // Just under and over the half hour is the same bedtime.
    [20.51, 20.49, true],
    [20.49, 20.51, true],
  ])("after dismissing %s, a usual bedtime of %s gives %s", (stored, now, expected) => {
    expect(isDriftDismissed(bedtime(now), { type: "bedtime", suggestedHour: stored })).toBe(expected);
  });

  it("keeps an old morning dismissal with minutes in it", () => {
    const morning = { type: "morning" as const, suggestedHour: 7, exactHour: 6.55, currentHour: 8 };
    expect(isDriftDismissed(morning, { type: "morning", suggestedHour: 6.425 })).toBe(true);
    expect(isDriftDismissed(morning, { type: "bedtime", suggestedHour: 6.425 })).toBe(false);
    expect(isDriftDismissed(morning, null)).toBe(false);
  });
});

describe("getAgeFallbackModel", () => {
  it.each([
    ["2 months, a day before turning 3", "2026-01-28", 5, { "0": 80, "1": 85, "2": 90, "3": 90 }, 90, 105],
    ["3 months", "2026-01-27", 4, { "0": 90, "1": 100, "2": 100 }, 100, 125],
    ["4 months", "2025-12-27", 4, { "0": 105, "1": 115, "2": 120 }, 115, 145],
    ["6 months", "2025-10-27", 3, { "0": 130, "1": 155 }, 155, 180],
    ["9 months", "2025-07-27", 2, { "0": 175 }, 195, 240],
    ["13 months", "2025-03-27", 2, { "0": 230 }, 220, 270],
    ["15 months", "2025-01-27", 1, {}, 290, 330],
    ["19 months", "2024-09-27", 1, {}, 300, 370],
  ])("starts from typical waits at %s", (_, birthDate, naps, waits, lastNapWait, bedtimeWait) => {
    const model = getAgeFallbackModel(new Date(birthDate), new Date("2026-04-27"))!;
    expect(model.primaryNapCount).toBe(naps);
    expect(model.secondaryNapCount).toBeNull();
    // The wait before the last nap is kept apart from the earlier ones.
    expect(model.penultimateWakeWindow).toBe(lastNapWait);
    expect(model.bedtimeWakeWindow).toBe(bedtimeWait);
    expect(model.startRelativeWakeWindows).toMatchObject(waits);
  });

  it("returns null for future birth date", () => {
    expect(getAgeFallbackModel(new Date("2027-01-01"), new Date("2026-04-27"))).toBeNull();
  });

  it("has correct wake window structure", () => {
    const model = getAgeFallbackModel(new Date("2025-12-27"), new Date("2026-04-27"))!;
    expect(Object.keys(model.startRelativeWakeWindows).length).toBeGreaterThan(0);
    expect(model.penultimateWakeWindow).toBeGreaterThan(0);
    expect(model.bedtimeWakeWindow).toBeGreaterThan(0);
    expect(model.medianNapDuration).toBe(45);
  });
});

describe("decideLogPastSleep", () => {
  const firstNap = (start: Date, end: Date, overrides?: Partial<StoredSleepEntry>) =>
    makeSleep(start.toISOString(), end.toISOString(), {
      morningClassification: "confirmed_first_nap",
      morningClassificationVersion: 1,
      ...overrides,
    });
  const decide = (
    start: Date,
    end: Date,
    sleeps: StoredSleepEntry[] = [],
    dayStartHour = 7
  ) => decideLogPastSleep(sleeps, { startedAt: start, endedAt: end }, dayStartHour);
  const asToday = { action: "save" };
  const savedNap = {
    action: "save",
    sleepType: "nap",
    morningClassification: "confirmed_first_nap",
  };
  const savedNight = {
    action: "save",
    sleepType: "night",
    morningClassification: "confirmed_night_continuation",
  };

  it("saves as today when the sleep starts outside the morning window", () => {
    expect(decide(ld(2026, 3, 10, 13), ld(2026, 3, 10, 14))).toEqual(asToday);
    expect(decide(ld(2026, 3, 10, 2, 30), ld(2026, 3, 10, 7, 30))).toEqual(asToday);
    expect(decide(ld(2026, 3, 10, 3, 56), ld(2026, 3, 10, 8))).toEqual(asToday);
    expect(decide(ld(2026, 3, 10, 7, 0), ld(2026, 3, 10, 8))).toEqual(asToday);
  });

  it("asks when the sleep starts in the window and ends after day start", () => {
    expect(decide(ld(2026, 3, 10, 5, 55), ld(2026, 3, 10, 8, 21))).toEqual({ action: "ask" });
    expect(decide(ld(2026, 3, 10, 3, 57), ld(2026, 3, 10, 7, 1))).toEqual({ action: "ask" });
  });

  it("saves a night continuation when the sleep ends at or before day start", () => {
    expect(decide(ld(2026, 3, 10, 5), ld(2026, 3, 10, 6, 30))).toEqual(savedNight);
    expect(decide(ld(2026, 3, 10, 3, 57), ld(2026, 3, 10, 7, 0))).toEqual(savedNight);
  });

  it("saves a nap without asking once an earlier first nap is set", () => {
    const sleeps = [firstNap(ld(2026, 3, 10, 4), ld(2026, 3, 10, 5))];
    expect(decide(ld(2026, 3, 10, 5, 40), ld(2026, 3, 10, 8), sleeps)).toEqual(savedNap);
    expect(decide(ld(2026, 3, 10, 5, 30), ld(2026, 3, 10, 6, 30), sleeps)).toEqual(savedNap);
  });

  it("ignores a first nap that is later, deleted, unconfirmed, or on another morning", () => {
    const start = ld(2026, 3, 10, 5);
    const end = ld(2026, 3, 10, 8);
    expect(decide(start, end, [firstNap(ld(2026, 3, 10, 5, 30), ld(2026, 3, 10, 6))])).toEqual({
      action: "ask",
    });
    expect(
      decide(start, end, [firstNap(ld(2026, 3, 10, 4), ld(2026, 3, 10, 4, 30), { deleted: true } as Partial<StoredSleepEntry>)])
    ).toEqual({ action: "ask" });
    expect(
      decide(start, end, [
        firstNap(ld(2026, 3, 10, 4), ld(2026, 3, 10, 4, 30), { morningClassification: "automatic" }),
      ])
    ).toEqual({ action: "ask" });
    expect(decide(start, end, [firstNap(ld(2026, 3, 9, 4), ld(2026, 3, 9, 4, 30))])).toEqual({
      action: "ask",
    });
    expect(decide(start, end, [firstNap(ld(2026, 3, 10, 3, 30), ld(2026, 3, 10, 4, 30))])).toEqual({
      action: "ask",
    });
  });

  it("follows the configured day start", () => {
    expect(decide(ld(2026, 3, 10, 5, 55), ld(2026, 3, 10, 8, 21), [], 6)).toEqual({ action: "ask" });
    expect(decide(ld(2026, 3, 10, 2, 57), ld(2026, 3, 10, 6, 0), [], 6)).toEqual(savedNight);
    expect(decide(ld(2026, 3, 10, 2, 56), ld(2026, 3, 10, 6, 30), [], 6)).toEqual(asToday);
    expect(decide(ld(2026, 3, 10, 6, 0), ld(2026, 3, 10, 7, 30), [], 6)).toEqual(asToday);
  });

  it("returns the window a first nap has to start in", () => {
    expect(getMorningWindow(ld(2026, 3, 10, 5, 55), 7)).toEqual({
      start: ld(2026, 3, 10, 3, 57),
      end: ld(2026, 3, 10, 7),
    });
  });
});

describe("a sleep saved through Log past never needs a morning answer", () => {
  const night = makeSleep(ld(2026, 3, 9, 20).toISOString(), ld(2026, 3, 10, 5).toISOString(), {
    type: "night",
    morningClassification: "automatic",
    morningClassificationVersion: 1,
  });
  const logged = (start: Date, end: Date, sleeps: StoredSleepEntry[], answer?: "nap" | "night") => {
    const decision = decideLogPastSleep(sleeps, { startedAt: start, endedAt: end }, 7);
    const morningClassification =
      decision.action === "ask"
        ? answer === "nap"
          ? "confirmed_first_nap"
          : "confirmed_night_continuation"
        : decision.morningClassification ?? "automatic";
    return makeSleep(start.toISOString(), end.toISOString(), {
      morningClassification,
      morningClassificationVersion: 1,
    });
  };
  const pending = (sleeps: StoredSleepEntry[]) =>
    findPendingMorningConfirmations(sleeps, 7, 25, ld(2026, 3, 10, 12));

  it("would ask about the same sleep had it been saved as unresolved", () => {
    const unresolved = makeSleep(ld(2026, 3, 10, 5, 55).toISOString(), ld(2026, 3, 10, 8, 21).toISOString(), {
      morningClassification: "unresolved",
      morningClassificationVersion: 1,
    });
    expect(pending([night, unresolved])).toEqual([unresolved]);
  });

  it.each(["nap", "night"] as const)("row 3 answered %s", (answer) => {
    const sleep = logged(ld(2026, 3, 10, 5, 55), ld(2026, 3, 10, 8, 21), [], answer);
    expect(pending([night, sleep])).toEqual([]);
  });

  it("row 4, with a night sleep logged before it afterwards", () => {
    const sleep = logged(ld(2026, 3, 10, 5, 40), ld(2026, 3, 10, 6, 30), []);
    expect(pending([night, sleep])).toEqual([]);
  });

  it("row 2, after the earlier first nap is deleted", () => {
    const earlier = makeSleep(ld(2026, 3, 10, 5, 10).toISOString(), ld(2026, 3, 10, 5, 30).toISOString(), {
      morningClassification: "confirmed_first_nap",
      morningClassificationVersion: 1,
    });
    const sleep = logged(ld(2026, 3, 10, 5, 56), ld(2026, 3, 10, 8), [earlier]);
    expect(sleep.morningClassification).toBe("confirmed_first_nap");
    expect(pending([night, sleep])).toEqual([]);
  });

  it("row 1 starts outside the window", () => {
    const sleep = logged(ld(2026, 3, 10, 13), ld(2026, 3, 10, 14), []);
    expect(pending([night, sleep])).toEqual([]);
  });
});

describe("no extra nap after a week with the same nap count", () => {
  // One day per entry, from Apr 10. Each day: night ends 08:00, naps of 60m spaced 3h apart,
  // bedtime 21:30.
  function buildDays(napCounts: number[]): ProcessedSleep[] {
    const sleeps: ProcessedSleep[] = [];
    napCounts.forEach((count, index) => {
      const day = 10 + index;
      sleeps.push(ps(ld(2026, 4, day - 1, 21, 30), ld(2026, 4, day, 8, 0)));
      for (let n = 0; n < count; n++) {
        const startHour = 11 + n * 3;
        sleeps.push(ps(ld(2026, 4, day, startHour, 0), ld(2026, 4, day, startHour + 1, 0)));
      }
    });
    const lastDay = 10 + napCounts.length - 1;
    sleeps.push(ps(ld(2026, 4, lastDay, 21, 30), ld(2026, 4, lastDay + 1, 8, 0)));
    return sleeps;
  }

  it("records the nap count when each of the last 7 days had the same count", () => {
    const model = computeSleepModel(buildDays([2, 2, 2, 2, 2, 2, 2]), 7, 19)!;
    expect(model.stableNapCount).toBe(2);
  });

  it("only looks at the most recent 7 days", () => {
    const model = computeSleepModel(buildDays([3, 2, 2, 2, 2, 2, 2, 2]), 7, 19)!;
    expect(model.stableNapCount).toBe(2);
  });

  it("has no stable nap count when one of the last 7 days differs", () => {
    const model = computeSleepModel(buildDays([2, 2, 3, 2, 2, 2, 2]), 7, 19)!;
    expect(model.stableNapCount).toBeNull();
  });

  it("has no stable nap count with fewer than 7 days of data", () => {
    const model = computeSleepModel(buildDays([2, 2, 2, 2, 2, 2]), 7, 19)!;
    expect(model.stableNapCount).toBeNull();
  });

  it("leaves the age-based starter model without a stable nap count", () => {
    const model = getAgeFallbackModel(ld(2026, 1, 1, 0), ld(2026, 10, 1, 12))!;
    expect(model.stableNapCount ?? null).toBeNull();
  });

  // A 10-month-old on 2 naps for a week. Second nap ended at 16:13, about 30 min earlier than
  // usual. Usual gap from the last nap to bed 277.5m, usual bedtime 21:30, first wake window 177m.
  const twoNapModel = {
    primaryNapCount: 2,
    secondaryNapCount: null as number | null,
    startRelativeWakeWindows: { "0": 177 },
    penultimateWakeWindow: 200,
    bedtimeWakeWindow: 277.5,
    medianNapDuration: 70,
    napCountDistribution: { 2: 6 },
    medianBedtimeStart: 21.5,
  };

  it("predicts bedtime instead of a third nap when the nap count was stable", () => {
    const model = { ...twoNapModel, stableNapCount: 2 };
    const result = predictNextSleep(model, 2, 2, ld(2026, 12, 21, 16, 13), 21, 7);
    expect(result!.type).toBe("bedtime");
    // 16:13 + 277.5m = 20:50:30
    expect(result!.predictedTime).toEqual(ld(2026, 12, 21, 20, 50, 30));
  });

  it("still suggests an extra nap when the nap count was not stable", () => {
    const model = { ...twoNapModel, stableNapCount: null };
    const result = predictNextSleep(model, 2, 2, ld(2026, 12, 21, 16, 13), 21, 7);
    expect(result!.type).toBe("nap");
    // 16:13 + 177m = 19:10
    expect(result!.predictedTime).toEqual(ld(2026, 12, 21, 19, 10));
  });

  it("still suggests an extra nap when the time to bedtime is over 1.5 times the usual gap", () => {
    // 13:00 to 21:30 = 510m, more than 1.5 × 277.5 = 416.25m
    const model = { ...twoNapModel, stableNapCount: 2 };
    const result = predictNextSleep(model, 2, 2, ld(2026, 12, 21, 13, 0), 21, 7);
    expect(result!.type).toBe("nap");
    // 13:00 + 177m = 15:57
    expect(result!.predictedTime).toEqual(ld(2026, 12, 21, 15, 57));
  });

  it("predicts bedtime when the time to bedtime is exactly 1.5 times the usual gap", () => {
    // 21:30 - 416.25m = 14:33:45
    const model = { ...twoNapModel, stableNapCount: 2 };
    const result = predictNextSleep(model, 2, 2, ld(2026, 12, 21, 14, 33, 45), 21, 7);
    expect(result!.type).toBe("bedtime");
  });
});
