import React, { createContext, useContext, useReducer, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import {
  GrowthStorageService,
  StoredGrowthEntry,
  CreateGrowthInput,
  UpdateGrowthInput,
} from "@/services/growth-storage";
import {
  fetchGrowthFromDatabase,
  createGrowthInDatabase,
  updateGrowthInDatabase,
  deleteGrowthFromDatabase,
} from "@/services/activity-sync-service";
import { useBaby } from "./baby-context";
import { useSync } from "./sync-context";
import { useAuth } from "./auth-context";
import { RemoteChange, tombstonedId, upsertById } from "@/services/sync";
import { useActivityRangeLoader } from "@/hooks/useActivityRangeLoader";
import { useBabySwitch } from "@/hooks/useBabySwitch";
import type { ActivityRangeLoadOptions, ActivityRangeStatus, UtcActivityRange } from "@/services/activity-range-loader";

export interface GrowthState {
  measurements: StoredGrowthEntry[];
  isLoading: boolean;
}

export type GrowthAction =
  | { type: "SET_MEASUREMENTS"; payload: StoredGrowthEntry[] }
  | { type: "ADD_MEASUREMENT"; payload: StoredGrowthEntry }
  | { type: "UPDATE_MEASUREMENT"; payload: StoredGrowthEntry }
  | { type: "DELETE_MEASUREMENT"; payload: string }
  | { type: "SET_LOADING"; payload: boolean }
  | { type: "REMOTE_INSERT"; payload: StoredGrowthEntry }
  | { type: "REMOTE_UPDATE"; payload: StoredGrowthEntry }
  | { type: "REMOTE_DELETE"; payload: string };

export const initialGrowthState: GrowthState = {
  measurements: [],
  isLoading: true,
};

export function growthReducer(state: GrowthState, action: GrowthAction): GrowthState {
  switch (action.type) {
    case "SET_MEASUREMENTS":
      return { ...state, measurements: action.payload };

    case "ADD_MEASUREMENT":
      return { ...state, measurements: upsertById(state.measurements, action.payload) };

    case "UPDATE_MEASUREMENT": {
      const updatedMeasurements = state.measurements.map((m) =>
        m.id === action.payload.id ? action.payload : m
      );
      return { ...state, measurements: updatedMeasurements };
    }

    case "DELETE_MEASUREMENT": {
      const filteredMeasurements = state.measurements.filter((m) => m.id !== action.payload);
      return { ...state, measurements: filteredMeasurements };
    }

    case "SET_LOADING":
      return { ...state, isLoading: action.payload };

    case "REMOTE_INSERT":
      return { ...state, measurements: upsertById(state.measurements, action.payload) };

    case "REMOTE_UPDATE": {
      return { ...state, measurements: upsertById(state.measurements, action.payload) };
    }

    case "REMOTE_DELETE": {
      const filteredMeasurements = state.measurements.filter(m => m.id !== action.payload);
      return { ...state, measurements: filteredMeasurements };
    }

    default:
      return state;
  }
}

interface GrowthContextValue extends GrowthState {
  addMeasurement: (input: CreateGrowthInput) => Promise<StoredGrowthEntry>;
  updateMeasurement: (
    measurementId: string,
    input: UpdateGrowthInput
  ) => Promise<StoredGrowthEntry | null>;
  deleteMeasurement: (measurementId: string) => Promise<boolean>;
  refreshMeasurements: () => Promise<void>;
  loadGrowthRange: (
    range: UtcActivityRange,
    options?: ActivityRangeLoadOptions
  ) => Promise<void>;
  getGrowthRangeStatus: (range: UtcActivityRange) => ActivityRangeStatus;
  getLastMeasurement: () => StoredGrowthEntry | null;
  getMeasurementHistory: (limit?: number) => StoredGrowthEntry[];
  getWeightChange: () => { change: number; hasPrevious: boolean } | null;
}

const GrowthContext = createContext<GrowthContextValue | null>(null);

export function GrowthProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(growthReducer, initialGrowthState);
  const { selectedBaby } = useBaby();
  const { subscribeToRemoteChanges, registerForegroundRefreshLoader } = useSync();
  const { user } = useAuth();
  // On a switch to another baby, clear the previous baby's entries so no screen
  // shows them while the new baby loads. Households with one baby never switch.
  const clearPreviousBabyData = useCallback(() => {
    dispatch({ type: "SET_MEASUREMENTS", payload: [] });
    dispatch({ type: "SET_LOADING", payload: true });
  }, []);
  const { isSwitchPending: isBabySwitchPending } = useBabySwitch(
    selectedBaby?.id,
    user ? `${user.id}:${user.householdId ?? "no-household"}` : "guest",
    clearPreviousBabyData
  );
  // In the render where the selected baby changes, show the new baby as still
  // loading instead of the previous baby's entries.
  const shownState = useMemo(
    () => (isBabySwitchPending ? { ...state, measurements: [], isLoading: true } : state),
    [isBabySwitchPending, state]
  );
  const acceptGrowthRange = useCallback((entries: StoredGrowthEntry[]) => {
    dispatch({ type: "SET_MEASUREMENTS", payload: entries });
  }, []);
  const {
    loadRange: loadGrowthRange,
    getRangeStatus: getGrowthRangeStatus,
  } = useActivityRangeLoader({
    table: "growth_measurements",
    babyId: selectedBaby?.id ?? null,
    authenticated: Boolean(user?.householdId),
    storageScope: `${user?.id ?? "guest"}:${user?.householdId ?? "local"}:${selectedBaby?.id ?? "none"}`,
    acceptEntries: acceptGrowthRange,
  });

  useEffect(() => {
    const unsubscribe = subscribeToRemoteChanges('growth_measurements', (change: RemoteChange) => {
      if (!selectedBaby) return;
      const data = change.new || change.old;
      if (data && data.baby_id !== selectedBaby.id) return;

      const removeId = tombstonedId(change);
      if (removeId) {
        dispatch({ type: "REMOTE_DELETE", payload: removeId });
        return;
      }

      switch (change.eventType) {
        case 'INSERT':
          if (change.new) dispatch({ type: "REMOTE_INSERT", payload: transformGrowthFromRemote(change.new) });
          break;
        case 'UPDATE':
          if (change.new) dispatch({ type: "REMOTE_UPDATE", payload: transformGrowthFromRemote(change.new) });
          break;
      }
    });
    return unsubscribe;
  }, [subscribeToRemoteChanges, selectedBaby]);

  const selectedBabyIdRef = useRef(selectedBaby?.id);
  useLayoutEffect(() => {
    selectedBabyIdRef.current = selectedBaby?.id;
  }, [selectedBaby?.id]);

  const loadMeasurements = useCallback(async (reportFailure = false) => {
    let remoteError: unknown;
    if (!selectedBaby) {
      dispatch({ type: "SET_MEASUREMENTS", payload: [] });
      dispatch({ type: "SET_LOADING", payload: false });
      return;
    }

    dispatch({ type: "SET_LOADING", payload: true });

    // A load that finishes after a switch to another baby is dropped, so the
    // previous baby's entries never show under the new one.
    const loadBabyId = selectedBaby.id;
    const isCurrentBaby = () => selectedBabyIdRef.current === loadBabyId;
    let measurements: StoredGrowthEntry[];

    try {
      if (user?.householdId) {
        try {
          measurements = await fetchGrowthFromDatabase(loadBabyId);
        } catch (error) {
          remoteError = error;
          console.error("[GrowthContext] Failed to fetch from database, using local:", error);
          measurements = await GrowthStorageService.getAllMeasurements(loadBabyId);
        }
      } else {
        measurements = await GrowthStorageService.getAllMeasurements(loadBabyId);
      }

      if (!isCurrentBaby()) return;
      dispatch({ type: "SET_MEASUREMENTS", payload: measurements });
    } finally {
      if (isCurrentBaby()) dispatch({ type: "SET_LOADING", payload: false });
    }
    if (reportFailure && remoteError) throw remoteError;
  }, [selectedBaby, user?.householdId]);

  useEffect(() => {
    void loadMeasurements();
  }, [loadMeasurements]);

  useEffect(
    () => registerForegroundRefreshLoader?.("growth_measurements", () => loadMeasurements(true)),
    [loadMeasurements, registerForegroundRefreshLoader]
  );

  const addMeasurement = useCallback(
    async (input: CreateGrowthInput): Promise<StoredGrowthEntry> => {
      let measurement: StoredGrowthEntry;

      if (user?.householdId && user?.id) {
        measurement = await createGrowthInDatabase(input, user.id);
      } else {
        measurement = await GrowthStorageService.addMeasurement(input);
      }

      dispatch({ type: "ADD_MEASUREMENT", payload: measurement });
      return measurement;
    },
    [user?.householdId, user?.id]
  );

  const updateMeasurement = useCallback(
    async (
      measurementId: string,
      input: UpdateGrowthInput
    ): Promise<StoredGrowthEntry | null> => {
      if (!selectedBaby) return null;

      let updated: StoredGrowthEntry | null;

      if (user?.householdId) {
        updated = await updateGrowthInDatabase(selectedBaby.id, measurementId, input);
      } else {
        updated = await GrowthStorageService.updateMeasurement(selectedBaby.id, measurementId, input);
      }

      if (updated) {
        dispatch({ type: "UPDATE_MEASUREMENT", payload: updated });
      }
      return updated;
    },
    [selectedBaby, user?.householdId]
  );

  const deleteMeasurement = useCallback(
    async (measurementId: string): Promise<boolean> => {
      if (!selectedBaby) return false;

      let result: boolean;

      if (user?.householdId) {
        result = await deleteGrowthFromDatabase(selectedBaby.id, measurementId);
      } else {
        result = await GrowthStorageService.deleteMeasurement(selectedBaby.id, measurementId);
      }

      if (result) {
        dispatch({ type: "DELETE_MEASUREMENT", payload: measurementId });
      }
      return result;
    },
    [selectedBaby, user?.householdId]
  );

  const getLastMeasurement = useCallback((): StoredGrowthEntry | null => {
    if (state.measurements.length === 0) return null;

    const sorted = [...state.measurements].sort(
      (a, b) => new Date(b.measuredAt).getTime() - new Date(a.measuredAt).getTime()
    );
    return sorted[0];
  }, [state.measurements]);

  const getMeasurementHistory = useCallback(
    (limit?: number): StoredGrowthEntry[] => {
      const sorted = [...state.measurements].sort(
        (a, b) => new Date(b.measuredAt).getTime() - new Date(a.measuredAt).getTime()
      );

      if (limit !== undefined) {
        return sorted.slice(0, limit);
      }

      return sorted;
    },
    [state.measurements]
  );

  const getWeightChange = useCallback((): { change: number; hasPrevious: boolean } | null => {
    const history = getMeasurementHistory();
    const withWeight = history.filter((m) => m.weightKg != null);

    if (withWeight.length < 1) return null;

    const latest = withWeight[0];

    if (withWeight.length < 2) {
      return { change: 0, hasPrevious: false };
    }

    const previous = withWeight[1];
    return {
      change: Math.round((latest.weightKg! - previous.weightKg!) * 1000),
      hasPrevious: true
    };
  }, [getMeasurementHistory]);

  const value: GrowthContextValue = useMemo(() => ({
    ...shownState,
    addMeasurement,
    updateMeasurement,
    deleteMeasurement,
    refreshMeasurements: loadMeasurements,
    loadGrowthRange,
    getGrowthRangeStatus,
    getLastMeasurement,
    getMeasurementHistory,
    getWeightChange,
  }), [shownState, addMeasurement, updateMeasurement, deleteMeasurement, loadMeasurements, loadGrowthRange, getGrowthRangeStatus, getLastMeasurement, getMeasurementHistory, getWeightChange]);

  return <GrowthContext.Provider value={value}>{children}</GrowthContext.Provider>;
}

export function useGrowth(): GrowthContextValue {
  const context = useContext(GrowthContext);
  if (!context) {
    throw new Error("useGrowth must be used within a GrowthProvider");
  }
  return context;
}

function transformGrowthFromRemote(data: Record<string, unknown>): StoredGrowthEntry {
  return {
    id: data.id as string,
    babyId: data.baby_id as string,
    measuredAt: data.measured_at as string,
    weightKg: data.weight_kg != null ? (data.weight_kg as number) : undefined,
    heightCm: data.height_cm != null ? (data.height_cm as number) : undefined,
    headCircumferenceCm: data.head_circumference_cm != null ? (data.head_circumference_cm as number) : undefined,
    notes: data.notes != null ? (data.notes as string) : undefined,
    loggedBy: data.logged_by as string | undefined,
    createdAt: (data.created_at as string) || new Date().toISOString(),
    updatedAt: (data.updated_at as string) || new Date().toISOString(),
  };
}
