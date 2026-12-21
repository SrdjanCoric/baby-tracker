import { act, render, waitFor } from "@testing-library/react-native";
import React from "react";
import { GrowthProvider, useGrowth } from "@/contexts/growth-context";
import { HealthProvider, useHealth } from "@/contexts/health-context";

// Growth and health load each baby's entries from the server. A load that is still
// on its way when the user switches to another baby must never show under the new baby.

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function mockDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const mockGrowthLoads = new Map<string, Deferred<unknown[]>>();
const mockHealthLoads = new Map<string, Deferred<unknown[]>>();
let mockSelectedBaby: { id: string; name: string } | null = { id: "baby-a", name: "Older" };

jest.mock("@/contexts/baby-context", () => ({
  useBaby: () => ({ selectedBaby: mockSelectedBaby }),
}));
jest.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1", householdId: "household-1" } }),
}));
jest.mock("@/contexts/sync-context", () => ({
  useSync: () => ({
    subscribeToRemoteChanges: () => () => undefined,
    registerForegroundRefreshLoader: () => () => undefined,
  }),
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("@/hooks/useActivityRangeLoader", () => ({
  useActivityRangeLoader: () => ({
    loadRange: jest.fn(),
    getRangeStatus: () => "loaded",
  }),
}));
jest.mock("@/services/activity-sync-service", () => ({
  fetchGrowthFromDatabase: (babyId: string) => {
    const load = mockDeferred<unknown[]>();
    mockGrowthLoads.set(babyId, load);
    return load.promise;
  },
  fetchHealthFromDatabase: (babyId: string) => {
    const load = mockDeferred<unknown[]>();
    mockHealthLoads.set(babyId, load);
    return load.promise;
  },
}));

function entry(id: string, babyId: string) {
  return {
    id,
    babyId,
    measuredAt: "2026-12-01T08:00:00.000Z",
    recordedAt: "2026-12-01T08:00:00.000Z",
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T08:00:00.000Z",
  };
}

type Shown = { growthIds: string[]; growthLoading: boolean; healthIds: string[]; healthLoading: boolean };
const shown: Shown[] = [];

function Probe() {
  const growth = useGrowth();
  const health = useHealth();
  shown.push({
    growthIds: growth.measurements.map((item) => item.id),
    growthLoading: growth.isLoading,
    healthIds: health.healthEntries.map((item) => item.id),
    healthLoading: health.isLoading,
  });
  return null;
}

function renderProviders() {
  return render(
    <GrowthProvider>
      <HealthProvider>
        <Probe />
      </HealthProvider>
    </GrowthProvider>
  );
}

describe("growth and health after a baby switch", () => {
  beforeEach(() => {
    mockGrowthLoads.clear();
    mockHealthLoads.clear();
    shown.length = 0;
    mockSelectedBaby = { id: "baby-a", name: "Older" };
  });

  it("drops the first baby's load when it finishes after the switch", async () => {
    const view = renderProviders();
    await waitFor(() => expect(mockGrowthLoads.has("baby-a") && mockHealthLoads.has("baby-a")).toBe(true));

    mockSelectedBaby = { id: "baby-b", name: "Newborn" };
    view.rerender(
      <GrowthProvider>
        <HealthProvider>
          <Probe />
        </HealthProvider>
      </GrowthProvider>
    );
    await waitFor(() => expect(mockGrowthLoads.has("baby-b") && mockHealthLoads.has("baby-b")).toBe(true));
    const switchedAt = shown.length;

    // The first baby's slow answers arrive after the switch.
    await act(async () => {
      mockGrowthLoads.get("baby-a")!.resolve([entry("growth-a", "baby-a")]);
      mockHealthLoads.get("baby-a")!.resolve([entry("health-a", "baby-a")]);
    });
    const afterStale = shown.at(-1)!;
    expect(afterStale.growthLoading).toBe(true);
    expect(afterStale.healthLoading).toBe(true);

    await act(async () => {
      mockGrowthLoads.get("baby-b")!.resolve([entry("growth-b", "baby-b")]);
      mockHealthLoads.get("baby-b")!.resolve([entry("health-b", "baby-b")]);
    });

    const afterSwitch = shown.slice(switchedAt);
    expect(afterSwitch.some((render) => render.growthIds.includes("growth-a"))).toBe(false);
    expect(afterSwitch.some((render) => render.healthIds.includes("health-a"))).toBe(false);
    expect(shown.at(-1)).toEqual({
      growthIds: ["growth-b"],
      growthLoading: false,
      healthIds: ["health-b"],
      healthLoading: false,
    });
  });
});
