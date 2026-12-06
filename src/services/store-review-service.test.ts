import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, string>());
const storeReviewMocks = vi.hoisted(() => ({
  isAvailableAsync: vi.fn(),
  requestReview: vi.fn(),
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storage.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      storage.delete(key);
    }),
  },
}));

vi.mock("expo-store-review", () => storeReviewMocks);

import AsyncStorage from "@react-native-async-storage/async-storage";
import { requestReview, shouldRequestReview } from "./store-review-service";

const FIRST_USE_KEY = "@store_review:first_use";
const PROMPT_HISTORY_KEY = "@store_review:prompt_history";
const LEGACY_LAST_PROMPT_KEY = "@store_review:last_prompt";
const LEGACY_PROMPT_COUNT_KEY = "@store_review:prompt_count";
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 7, 9, 12, 0, 0);

describe("store review cadence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    storage.clear();
    storage.set(
      FIRST_USE_KEY,
      new Date(NOW.getTime() - 8 * DAY_MS).toISOString()
    );
    storeReviewMocks.isAvailableAsync.mockResolvedValue(true);
    storeReviewMocks.requestReview.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("refuses a fourth automatic prompt inside the trailing year", async () => {
    storage.set(
      PROMPT_HISTORY_KEY,
      JSON.stringify(
        [70, 130, 200].map((daysAgo) =>
          new Date(NOW.getTime() - daysAgo * DAY_MS).toISOString()
        )
      )
    );

    await expect(shouldRequestReview(100)).resolves.toBe(false);
  });

  it("allows another prompt after the third-oldest entry ages out", async () => {
    storage.set(
      PROMPT_HISTORY_KEY,
      JSON.stringify(
        [366, 230, 100].map((daysAgo) =>
          new Date(NOW.getTime() - daysAgo * DAY_MS).toISOString()
        )
      )
    );

    await expect(shouldRequestReview(100)).resolves.toBe(true);
  });

  it.each([
    ["refuses a second prompt 29 days after the first", [29], false],
    ["allows a second prompt 30 days after the first", [30], true],
    ["refuses a third prompt 89 days after the second", [120, 89], false],
    ["allows a third prompt 90 days after the second", [120, 90], true],
  ])("%s", async (_description, daysAgoList, expected) => {
    storage.set(
      PROMPT_HISTORY_KEY,
      JSON.stringify(
        daysAgoList.map((daysAgo) =>
          new Date(NOW.getTime() - daysAgo * DAY_MS).toISOString()
        )
      )
    );

    await expect(shouldRequestReview(100)).resolves.toBe(expected);
  });

  it("honors a recent prompt when another history timestamp is invalid", async () => {
    storage.set(
      PROMPT_HISTORY_KEY,
      JSON.stringify([
        "not-a-date",
        new Date(NOW.getTime() - DAY_MS).toISOString(),
      ])
    );

    await expect(shouldRequestReview(100)).resolves.toBe(false);
  });

  it.each([
    ["truncated JSON", '["2026-01-04T10:0'],
    ["non-array JSON", "3"],
  ])("self-heals %s prompt history", async (_description, persistedValue) => {
    storage.set(PROMPT_HISTORY_KEY, persistedValue);

    await expect(shouldRequestReview(100)).resolves.toBe(true);
    expect(storage.get(PROMPT_HISTORY_KEY)).toBe("[]");
  });

  it("records a prompt while pruning history older than one year", async () => {
    const recentPrompt = new Date(NOW.getTime() - 100 * DAY_MS).toISOString();
    storage.set(
      PROMPT_HISTORY_KEY,
      JSON.stringify([
        new Date(NOW.getTime() - 366 * DAY_MS).toISOString(),
        recentPrompt,
      ])
    );

    await requestReview();

    expect(storeReviewMocks.requestReview).toHaveBeenCalledOnce();
    expect(JSON.parse(storage.get(PROMPT_HISTORY_KEY) ?? "[]")).toEqual([
      recentPrompt,
      NOW.toISOString(),
    ]);
  });

  it("does not issue legacy cleanup writes for current prompt history", async () => {
    storage.set(
      PROMPT_HISTORY_KEY,
      JSON.stringify([
        new Date(NOW.getTime() - 90 * DAY_MS).toISOString(),
      ])
    );

    await expect(shouldRequestReview(100)).resolves.toBe(true);
    await requestReview();

    expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
  });

  it("does not issue legacy cleanup writes without legacy state", async () => {
    await expect(shouldRequestReview(100)).resolves.toBe(true);

    expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
  });

  it("migrates a legacy last prompt and preserves its cooldown", async () => {
    const legacyLastPrompt = new Date(
      NOW.getTime() - 20 * DAY_MS
    ).toISOString();
    storage.set(LEGACY_LAST_PROMPT_KEY, legacyLastPrompt);
    storage.set(LEGACY_PROMPT_COUNT_KEY, "3");

    await expect(shouldRequestReview(100)).resolves.toBe(false);
    expect(JSON.parse(storage.get(PROMPT_HISTORY_KEY) ?? "[]")).toEqual([
      legacyLastPrompt,
    ]);
    expect(storage.has(LEGACY_LAST_PROMPT_KEY)).toBe(false);
    expect(storage.has(LEGACY_PROMPT_COUNT_KEY)).toBe(false);
  });

  it("cleans an orphaned legacy count when its timestamp was never written", async () => {
    storage.set(LEGACY_PROMPT_COUNT_KEY, "3");

    await expect(shouldRequestReview(100)).resolves.toBe(true);
    expect(storage.has(LEGACY_LAST_PROMPT_KEY)).toBe(false);
    expect(storage.has(LEGACY_PROMPT_COUNT_KEY)).toBe(false);
  });

  it("cleans stale legacy keys when prompt history already exists", async () => {
    const existingPrompt = new Date(
      NOW.getTime() - 90 * DAY_MS
    ).toISOString();
    storage.set(PROMPT_HISTORY_KEY, JSON.stringify([existingPrompt]));
    storage.set(
      LEGACY_LAST_PROMPT_KEY,
      new Date(NOW.getTime() - 30 * DAY_MS).toISOString()
    );
    storage.set(LEGACY_PROMPT_COUNT_KEY, "3");

    await expect(shouldRequestReview(100)).resolves.toBe(true);
    expect(JSON.parse(storage.get(PROMPT_HISTORY_KEY) ?? "[]")).toEqual([
      existingPrompt,
    ]);
    expect(storage.has(LEGACY_LAST_PROMPT_KEY)).toBe(false);
    expect(storage.has(LEGACY_PROMPT_COUNT_KEY)).toBe(false);
  });

  it("refuses review before 50 recorded activities", async () => {
    await expect(shouldRequestReview(49)).resolves.toBe(false);
  });

  it("allows review once a week of use reaches 50 recorded activities", async () => {
    await expect(shouldRequestReview(50)).resolves.toBe(true);
  });

  it("refuses review during the first seven days of use", async () => {
    storage.set(
      FIRST_USE_KEY,
      new Date(NOW.getTime() - 6 * DAY_MS).toISOString()
    );

    await expect(shouldRequestReview(100)).resolves.toBe(false);
  });

  it.each([
    ["refuses review before 08:00", 7, 59, false],
    ["allows review from 08:00", 8, 0, true],
    ["allows review until 21:00", 20, 59, true],
    ["refuses review from 21:00", 21, 0, false],
  ])("%s", async (_description, hour, minute, expected) => {
    vi.setSystemTime(new Date(2026, 7, 9, hour, minute, 0));

    await expect(shouldRequestReview(100)).resolves.toBe(expected);
  });

  it("refuses review when the platform API is unavailable", async () => {
    storeReviewMocks.isAvailableAsync.mockResolvedValue(false);

    await expect(shouldRequestReview(100)).resolves.toBe(false);
  });
});
