import { useTimerMutationAccessError } from "@/hooks/useTimerMutationAccessError";
import { TimerNoteStorage } from "@/services/timer-note-storage";
import React, {
  createContext,
  useContext,
  useReducer,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  FeedingStorageService,
  StoredFeedingEntry,
  CreateFeedingInput,
  UpdateFeedingInput,
} from "@/services/feeding-storage";
import {
  fetchFeedingsFromDatabase,
  createFeedingInDatabase,
  updateFeedingInDatabase,
  deleteFeedingFromDatabase,
} from "@/services/activity-sync-service";
import type {
  BreastSide,
  FeedingType,
  BottleContentType,
  SolidAmount,
  SolidReaction,
} from "@/constants/activities";
import { useBaby } from "./baby-context";
import { computeSuggestedSide } from "@/utils/feeding-sessions";
import { calculateTimerDurationSeconds } from "@/utils/timer-duration";
import { useSync } from "./sync-context";
import { useAuth } from "./auth-context";
import { useActiveTimers } from "./active-timers-context";
import { RemoteChange, tombstonedId, upsertById } from "@/services/sync";
import {
  acquireTimerLock,
  releaseTimerLockDurably,
  updateTimerData,
  getActiveTimerSnapshotForBaby,
  type ActiveTimerLock as ServerActiveTimerLock,
} from "@/services/active-timer-service";
import {
  startTimerLiveActivity,
  endTimerLiveActivity,
  endLiveActivityByType,
  updateTimerLiveActivity,
  syncTimerLiveActivityPause,
} from "@/services/live-activity-service";
import type { BreastSide as LiveActivityBreastSide } from "@/services/live-activity-service";
import {
  BabyProviderBinding,
  type BabyProviderBindingToken,
  useBabyProviderBinding,
} from "@/hooks/useBabyProviderBinding";
import { useBabySwitch } from "@/hooks/useBabySwitch";
import {
  acceptTimerCompletion,
  discardTimerCompletion,
  createTimerIdentity,
  markTimerCompletionDurable,
  type TimerIdentity,
} from "@/services/timer-completion-service";
import { isTimerStarter } from "@/services/timer-starter";
import { type TimerLockReconciliationState } from "@/services/timer-lock-reconciliation";
import {
  shouldDiscardActiveSession,
  editRunningTimerStartTime,
  restoreTimerLifecycle,
  syncObservedOwnedTimerLock,
  stopRemoteTimerLifecycle,
} from "@/services/timer-lifecycle";
import { moveFeedingTimerStart, resolveFirstSide } from "@/utils/feeding-side-time";
import { createFeedingTimerAdapter } from "@/services/timer-adapters/feeding-timer-adapter";
import { useLongTimerStop } from "@/hooks/useLongTimerStop";
import type { TimerKept } from "@/services/long-timer-questions";
import { useActivityRangeLoader } from "@/hooks/useActivityRangeLoader";
import type {
  ActivityRangeLoadOptions,
  ActivityRangeStatus,
  UtcActivityRange,
} from "@/services/activity-range-loader";

export interface ActiveTimer extends TimerIdentity {
  isRunning: boolean;
  lockState: TimerLockReconciliationState;
  isPaused: boolean;
  startTime: Date;
  side?: BreastSide;
  firstSide?: BreastSide;
  leftAccumulatedSeconds: number;
  rightAccumulatedSeconds: number;
  currentSideStartedAt: Date;
  totalPausedMs: number;
  pausedAt?: Date;
  lastResumedAt?: Date;
}

export interface FeedingState {
  feedings: StoredFeedingEntry[];
  activeTimer: ActiveTimer | null;
  lastBreastSide: BreastSide | null;
  isLoading: boolean;
}

export type FeedingAction =
  | { type: "SET_FEEDINGS"; payload: StoredFeedingEntry[] }
  | { type: "ADD_FEEDING"; payload: StoredFeedingEntry }
  | { type: "UPDATE_FEEDING"; payload: StoredFeedingEntry }
  | { type: "DELETE_FEEDING"; payload: string }
  | { type: "SET_LOADING"; payload: boolean }
  | { type: "SET_LAST_BREAST_SIDE"; payload: BreastSide | null }
  | {
      type: "START_TIMER";
      payload: {
        startTime: Date;
        side?: BreastSide;
        lockState: TimerLockReconciliationState;
      } & TimerIdentity;
    }
  | { type: "RESTORE_TIMER"; payload: ActiveTimer }
  | {
      type: "EDIT_TIMER_START";
      payload: {
        startedAt: Date;
        currentSideStartedAt: Date;
        leftAccumulatedSeconds: number;
        rightAccumulatedSeconds: number;
        firstSide?: BreastSide;
      };
    }
  | { type: "STOP_TIMER" }
  | {
      type: "UPDATE_TIMER_SIDE";
      payload: {
        side: BreastSide;
        accumulatedSeconds: number;
        firstSide?: BreastSide;
      };
    }
  | {
      type: "PAUSE_TIMER";
      payload: { accumulatedSeconds: number; pausedAt: Date };
    }
  | {
      type: "RESUME_TIMER";
      payload: {
        resumedAt: Date;
        totalPausedMs: number;
        leftAccumulatedSeconds: number;
        rightAccumulatedSeconds: number;
      };
    }
  | {
      type: "SYNC_TIMER_PAUSE";
      payload: {
        isPaused: boolean;
        pausedAt?: Date;
        lastResumedAt?: Date;
        totalPausedMs: number;
        leftAccumulatedSeconds: number;
        rightAccumulatedSeconds: number;
        currentSideStartedAt: Date;
        firstSide?: BreastSide;
      };
    }
  | { type: "REMOTE_INSERT"; payload: StoredFeedingEntry }
  | { type: "REMOTE_UPDATE"; payload: StoredFeedingEntry }
  | { type: "REMOTE_DELETE"; payload: string };

export const initialFeedingState: FeedingState = {
  feedings: [],
  activeTimer: null,
  lastBreastSide: null,
  isLoading: true,
};

export function feedingReducer(
  state: FeedingState,
  action: FeedingAction
): FeedingState {
  switch (action.type) {
    case "SET_FEEDINGS":
      return { ...state, feedings: action.payload };

    case "ADD_FEEDING": {
      const newFeedings = upsertById(state.feedings, action.payload);
      const newState: FeedingState = { ...state, feedings: newFeedings };
      if (action.payload.type === "breast") {
        const suggested = computeSuggestedSide(newFeedings);
        if (suggested !== null) {
          newState.lastBreastSide = suggested;
        }
      }
      return newState;
    }

    case "UPDATE_FEEDING": {
      const updatedFeedings = state.feedings.map((f) =>
        f.id === action.payload.id ? action.payload : f
      );
      return { ...state, feedings: updatedFeedings };
    }

    case "DELETE_FEEDING": {
      const filteredFeedings = state.feedings.filter(
        (f) => f.id !== action.payload
      );
      return { ...state, feedings: filteredFeedings };
    }

    case "SET_LOADING":
      return { ...state, isLoading: action.payload };

    case "SET_LAST_BREAST_SIDE":
      return { ...state, lastBreastSide: action.payload };

    case "START_TIMER":
      return {
        ...state,
        activeTimer: {
          isRunning: true,
          isPaused: false,
          lockState: action.payload.lockState,
          startTime: action.payload.startTime,
          timerInstanceId: action.payload.timerInstanceId,
          activityId: action.payload.activityId,
          side: action.payload.side,
          firstSide: action.payload.side,
          leftAccumulatedSeconds: 0,
          rightAccumulatedSeconds: 0,
          currentSideStartedAt: action.payload.startTime,
          totalPausedMs: 0,
        },
      };

    case "RESTORE_TIMER":
      return {
        ...state,
        activeTimer: action.payload,
      };

    case "EDIT_TIMER_START":
      if (!state.activeTimer) return state;
      return {
        ...state,
        activeTimer: {
          ...state.activeTimer,
          startTime: action.payload.startedAt,
          currentSideStartedAt: action.payload.currentSideStartedAt,
          leftAccumulatedSeconds: action.payload.leftAccumulatedSeconds,
          rightAccumulatedSeconds: action.payload.rightAccumulatedSeconds,
          firstSide: action.payload.firstSide,
        },
      };

    case "STOP_TIMER":
      return { ...state, activeTimer: null };

    case "UPDATE_TIMER_SIDE": {
      if (!state.activeTimer) return state;
      const { side, accumulatedSeconds } = action.payload;
      const prevSide = state.activeTimer.side;

      let leftAccumulated = state.activeTimer.leftAccumulatedSeconds;
      let rightAccumulated = state.activeTimer.rightAccumulatedSeconds;

      if (prevSide === "left") {
        leftAccumulated += accumulatedSeconds;
      } else if (prevSide === "right") {
        rightAccumulated += accumulatedSeconds;
      } else if (prevSide === "both") {
        leftAccumulated += accumulatedSeconds;
        rightAccumulated += accumulatedSeconds;
      }

      return {
        ...state,
        activeTimer: {
          ...state.activeTimer,
          side,
          firstSide: action.payload.firstSide,
          leftAccumulatedSeconds: leftAccumulated,
          rightAccumulatedSeconds: rightAccumulated,
          currentSideStartedAt: new Date(),
        },
      };
    }

    case "PAUSE_TIMER": {
      if (!state.activeTimer) return state;
      const { accumulatedSeconds, pausedAt } = action.payload;
      const prevSide = state.activeTimer.side;
      let leftAccumulated = state.activeTimer.leftAccumulatedSeconds;
      let rightAccumulated = state.activeTimer.rightAccumulatedSeconds;

      if (prevSide === "left") {
        leftAccumulated += accumulatedSeconds;
      } else if (prevSide === "right") {
        rightAccumulated += accumulatedSeconds;
      } else if (prevSide === "both") {
        leftAccumulated += accumulatedSeconds;
        rightAccumulated += accumulatedSeconds;
      }

      return {
        ...state,
        activeTimer: {
          ...state.activeTimer,
          isPaused: true,
          pausedAt,
          leftAccumulatedSeconds: leftAccumulated,
          rightAccumulatedSeconds: rightAccumulated,
        },
      };
    }

    case "RESUME_TIMER": {
      if (!state.activeTimer) return state;
      return {
        ...state,
        activeTimer: {
          ...state.activeTimer,
          isPaused: false,
          pausedAt: undefined,
          totalPausedMs: action.payload.totalPausedMs,
          lastResumedAt: action.payload.resumedAt,
          currentSideStartedAt: action.payload.resumedAt,
          leftAccumulatedSeconds: action.payload.leftAccumulatedSeconds,
          rightAccumulatedSeconds: action.payload.rightAccumulatedSeconds,
        },
      };
    }

    case "SYNC_TIMER_PAUSE":
      if (!state.activeTimer) return state;
      return {
        ...state,
        activeTimer: {
          ...state.activeTimer,
          isPaused: action.payload.isPaused,
          pausedAt: action.payload.isPaused
            ? action.payload.pausedAt
            : undefined,
          totalPausedMs: action.payload.totalPausedMs,
          lastResumedAt: action.payload.lastResumedAt,
          leftAccumulatedSeconds: action.payload.leftAccumulatedSeconds,
          rightAccumulatedSeconds: action.payload.rightAccumulatedSeconds,
          currentSideStartedAt: action.payload.currentSideStartedAt,
          firstSide: action.payload.firstSide,
        },
      };

    case "REMOTE_INSERT": {
      const newFeedings = upsertById(state.feedings, action.payload);
      const newState: FeedingState = { ...state, feedings: newFeedings };
      if (action.payload.type === "breast") {
        const suggested = computeSuggestedSide(newFeedings);
        if (suggested !== null) {
          newState.lastBreastSide = suggested;
        }
      }
      return newState;
    }

    case "REMOTE_UPDATE": {
      return { ...state, feedings: upsertById(state.feedings, action.payload) };
    }

    case "REMOTE_DELETE": {
      const filteredFeedings = state.feedings.filter(
        (f) => f.id !== action.payload
      );
      return { ...state, feedings: filteredFeedings };
    }

    default:
      return state;
  }
}

export interface TimerLockResult {
  success: boolean;
  lockedByName?: string;
}

interface FeedingContextValue extends FeedingState {
  babyBinding: BabyProviderBinding;
  isStopping: boolean;
  startBreastfeeding: (
    side: BreastSide,
    requestedStartTime?: Date,
    requestedIdentity?: TimerIdentity
  ) => Promise<TimerLockResult>;
  stopBreastfeeding: (
    requestedEndTime?: Date
  ) => Promise<StoredFeedingEntry | null | TimerKept>;
  discardBreastfeeding: () => Promise<boolean>;
  stopRemoteBreastfeeding: (
    requestedEndTime?: Date
  ) => Promise<StoredFeedingEntry | null | TimerKept>;
  editBreastfeedingStartTime: (startedAt: Date) => Promise<void>;
  changeSide: (side: BreastSide) => void;
  pauseBreastfeeding: (requestedPauseTime?: Date) => Promise<void>;
  resumeBreastfeeding: (
    requestedResumeTime?: Date,
    widgetPauseDurationMs?: number
  ) => Promise<void>;
  suggestedSide: BreastSide;
  addFeeding: (input: CreateFeedingInput) => Promise<StoredFeedingEntry>;
  updateFeeding: (
    feedingId: string,
    input: UpdateFeedingInput
  ) => Promise<StoredFeedingEntry | null>;
  deleteFeeding: (feedingId: string) => Promise<boolean>;
  refreshFeedings: () => Promise<void>;
  loadFeedingRange: (
    range: UtcActivityRange,
    options?: ActivityRangeLoadOptions
  ) => Promise<void>;
  getFeedingRangeStatus: (range: UtcActivityRange) => ActivityRangeStatus;
  getLastFeeding: () => StoredFeedingEntry | null;
}

const FeedingContext = createContext<FeedingContextValue | null>(null);

export function FeedingProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(feedingReducer, initialFeedingState);
  const { selectedBaby } = useBaby();
  const { subscribeToRemoteChanges, registerForegroundRefreshLoader } = useSync();
  const { user } = useAuth();
  const {
    locks: activeTimerLocks = [],
    isLoading: activeTimerLocksLoading = true,
    getLockForActivity,
    refreshLocks,
  } = useActiveTimers();
  const liveActivityIdRef = useRef<string | null>(null);
  const isStoppingRef = useRef(false);
  const [isStopping, setIsStopping] = useState(false);
  const stopVersionRef = useRef(0);
  const handleTimerAccessError = useTimerMutationAccessError(
    selectedBaby?.id, user?.id, state.activeTimer?.timerInstanceId,
    async () => {
      if (!selectedBaby) return;
      stopVersionRef.current++;
      const activityId = liveActivityIdRef.current;
      liveActivityIdRef.current = null;
      dispatch({ type: "STOP_TIMER" });
      await FeedingStorageService.clearActiveTimer(selectedBaby.id);
      const endedById = activityId ? await endTimerLiveActivity(activityId) : false;
      if (!endedById) await endLiveActivityByType("feeding");
    }
  );
  const observedOwnedTimerRef = useRef<string | null>(null);
  // On a switch to another baby, forget the previous baby's running timer in
  // memory only. Nothing is stopped: it stays in storage and on the server,
  // the load for the new baby restores that baby's own timer, and switching
  // back restores this one. The Lock Screen shows one timer per type, for the
  // selected baby.
  const forgetPreviousBabyData = useCallback(() => {
    liveActivityIdRef.current = null;
    observedOwnedTimerRef.current = null;
    dispatch({ type: "STOP_TIMER" });
    // Clear the previous baby's entries so no screen shows them while the new baby loads.
    dispatch({ type: "SET_FEEDINGS", payload: [] });
    dispatch({ type: "SET_LOADING", payload: true });
  }, []);
  const { isSwitchPending: isBabySwitchPending, isBabySelected } = useBabySwitch(
    selectedBaby?.id,
    user ? `${user.id}:${user.householdId ?? "no-household"}` : "guest",
    forgetPreviousBabyData
  );
  // The baby a stop in progress belongs to. Restores for another baby are not
  // held back by it, so switching during a slow save still shows the newly
  // selected baby's own timer.
  const stoppingBabyIdRef = useRef<string | null>(null);
  const selectedBabyActiveTimer = isBabySwitchPending
    ? null
    : state.activeTimer;
  // In the render where the selected baby changes, show the new baby as still
  // loading instead of the previous baby's entries.
  const shownState = useMemo(
    () => (isBabySwitchPending ? { ...state, feedings: [], isLoading: true } : state),
    [isBabySwitchPending, state]
  );
  const {
    babyBinding,
    beginBabyBinding,
    finishBabyBinding,
    isCurrentBabyBinding,
  } = useBabyProviderBinding(selectedBaby?.id ?? null);
  const acceptFeedingRange = useCallback((entries: StoredFeedingEntry[]) => {
    dispatch({ type: "SET_FEEDINGS", payload: entries });
  }, []);
  const { loadRange: loadFeedingRange, getRangeStatus: getFeedingRangeStatus } =
    useActivityRangeLoader({
      table: "feedings",
      babyId: selectedBaby?.id ?? null,
      authenticated: Boolean(user?.householdId),
      storageScope: `${user?.id ?? "guest"}:${user?.householdId ?? "local"}:${selectedBaby?.id ?? "none"}`,
      acceptEntries: acceptFeedingRange,
    });

  useEffect(() => {
    const unsubscribe = subscribeToRemoteChanges(
      "feedings",
      (change: RemoteChange) => {
        if (!selectedBaby) return;

        const data = change.new || change.old;
        if (data && data.baby_id !== selectedBaby.id) return;

        const removeId = tombstonedId(change);
        if (removeId) {
          dispatch({ type: "REMOTE_DELETE", payload: removeId });
          return;
        }

        switch (change.eventType) {
          case "INSERT":
            if (change.new) {
              dispatch({
                type: "REMOTE_INSERT",
                payload: transformFeedingFromRemote(change.new),
              });
            }
            break;
          case "UPDATE":
            if (change.new) {
              dispatch({
                type: "REMOTE_UPDATE",
                payload: transformFeedingFromRemote(change.new),
              });
            }
            break;
        }
      }
    );

    return unsubscribe;
  }, [subscribeToRemoteChanges, selectedBaby]);

  const restoreFeedingTimer = useCallback(
    async (
      feedings: StoredFeedingEntry[],
      bindingToken: BabyProviderBindingToken,
      stopVersionAtStart: number,
      timerSnapshot?: Promise<readonly ServerActiveTimerLock[]>
    ) => {
      if (!selectedBaby) return;

      const adapter = createFeedingTimerAdapter({
        babyId: selectedBaby.id,
        dispatchRestoreTimer: (restoredTimer) => {
          if (isBabySelected(selectedBaby.id)) {
            dispatch({ type: "RESTORE_TIMER", payload: restoredTimer });
          }
        },
      });

      await restoreTimerLifecycle({
        adapter,
        baby: selectedBaby,
        user: user?.id
          ? { id: user.id, householdId: user.householdId ?? undefined }
          : null,
        completedRecords: feedings,
        stopVersionAtStart,
        currentStopVersion: () => stopVersionRef.current,
        isStopping: () =>
          isStoppingRef.current &&
          stoppingBabyIdRef.current === selectedBaby.id,
        isCurrentBabyBinding: () => isCurrentBabyBinding(bindingToken),
        liveActivityIdRef,
        refreshLocks,
        persistRecord: (input, completion) =>
          user?.householdId && user.id
            ? createFeedingInDatabase(input, user.id, {
                timerInstanceId: completion.timerInstanceId,
                startedAt: completion.startedAt,
              })
            : FeedingStorageService.addFeeding(input),
        dispatchStopTimer: () => {
          if (isBabySelected(selectedBaby.id)) dispatch({ type: "STOP_TIMER" });
        },
        dispatchAddRecord: (record) => {
          if (isBabySelected(selectedBaby.id)) {
            dispatch({ type: "ADD_FEEDING", payload: record });
          }
        },
        errorLabel: "[FeedingContext]",
        timerSnapshot,
      });
    },
    [
      isBabySelected,
      isCurrentBabyBinding,
      refreshLocks,
      selectedBaby,
      user?.householdId,
      user?.id,
    ]
  );

  const loadFeedings = useCallback(async (reportFailure = false) => {
    let loadError: unknown;
    const bindingToken = beginBabyBinding(selectedBaby?.id ?? null);
    const isCurrentBinding = () => isCurrentBabyBinding(bindingToken);
    if (!selectedBaby) {
      dispatch({ type: "SET_FEEDINGS", payload: [] });
      dispatch({ type: "SET_LOADING", payload: false });
      finishBabyBinding(bindingToken, "ready");
      return;
    }

    const stopVersionAtStart = stopVersionRef.current;
    const timerSnapshot = user?.id && user.householdId
      ? getActiveTimerSnapshotForBaby(selectedBaby.id)
      : undefined;
    void timerSnapshot?.catch(() => undefined);
    let bindingStatus: "ready" | "error" = "ready";
    dispatch({ type: "SET_LOADING", payload: true });

    try {
      let feedings: StoredFeedingEntry[];

      if (user?.householdId) {
        try {
          feedings = await fetchFeedingsFromDatabase(selectedBaby.id);
        } catch (error) {
          loadError = error;
          if (!isCurrentBinding()) return;
          console.error(
            "[FeedingContext] Failed to fetch from database, using local:",
            error
          );
          feedings = await FeedingStorageService.getAllFeedings(
            selectedBaby.id
          );
        }
      } else {
        feedings = await FeedingStorageService.getAllFeedings(selectedBaby.id);
      }

      if (!isCurrentBinding()) return;
      dispatch({ type: "SET_FEEDINGS", payload: feedings });

      const suggestedSide = computeSuggestedSide(feedings);
      dispatch({ type: "SET_LAST_BREAST_SIDE", payload: suggestedSide });

      await restoreFeedingTimer(feedings, bindingToken, stopVersionAtStart, timerSnapshot);
    } catch (error) {
      loadError = error;
      if (!isCurrentBinding()) return;
      bindingStatus = "error";
      console.error("[FeedingContext] Failed to load feedings:", error);
    } finally {
      if (isCurrentBinding()) {
        dispatch({ type: "SET_LOADING", payload: false });
        finishBabyBinding(bindingToken, bindingStatus);
      }
    }
    if (reportFailure && loadError) throw loadError;
  }, [
    beginBabyBinding,
    finishBabyBinding,
    isCurrentBabyBinding,
    restoreFeedingTimer,
    selectedBaby,
    user?.householdId,
    user?.id,
  ]);

  useEffect(() => {
    void loadFeedings();
  }, [loadFeedings]);

  useEffect(() => {
    const babyId = selectedBaby?.id;
    void syncObservedOwnedTimerLock({
      timerDataCodec: createFeedingTimerAdapter({
        babyId: babyId ?? "",
        dispatchRestoreTimer: () => {},
      }).timerDataCodec,
      activityType: "feeding",
      babyId,
      userId: user?.id,
      activeTimer: selectedBabyActiveTimer,
      locks: activeTimerLocks,
      locksLoading: activeTimerLocksLoading,
      observedTimerInstanceIdRef: observedOwnedTimerRef,
      onPauseChange: async (
        {
          isPaused,
          pausedAt,
          lastResumedAt,
          totalPausedMs,
          payload,
        },
        activeTimer
      ) => {
        if (!babyId) return;
        const { leftAccumulatedSeconds, rightAccumulatedSeconds } = payload;
        const firstSide = payload.firstSide ?? activeTimer.firstSide;
        const currentSideStartedAt = new Date(payload.currentSideStartedAt);
        dispatch({
          type: "SYNC_TIMER_PAUSE",
          payload: {
            isPaused,
            pausedAt,
            lastResumedAt,
            totalPausedMs,
            leftAccumulatedSeconds,
            rightAccumulatedSeconds,
            currentSideStartedAt,
            firstSide,
          },
        });
        if (liveActivityIdRef.current) {
          await syncTimerLiveActivityPause(liveActivityIdRef.current, "feeding", {
            startTime: activeTimer.startTime,
            isPaused,
            pausedAt,
            totalPausedMs,
          });
        }
        await FeedingStorageService.setActiveTimer(babyId, {
          timerInstanceId: activeTimer.timerInstanceId,
          activityId: activeTimer.activityId,
          startedAt: activeTimer.startTime.toISOString(),
          side: activeTimer.side,
          firstSide,
          type: "breast",
          leftAccumulatedSeconds,
          rightAccumulatedSeconds,
          currentSideStartedAt: currentSideStartedAt.toISOString(),
          liveActivityId: liveActivityIdRef.current ?? undefined,
          isPaused,
          pausedAt: pausedAt?.toISOString(),
          lastResumedAt: lastResumedAt?.toISOString(),
          totalPausedMs,
          lockState: activeTimer.lockState,
        });
      },
      onVanished: async () => {
        if (!babyId) return;
        stopVersionRef.current++;
        const endedById = liveActivityIdRef.current
          ? await endTimerLiveActivity(liveActivityIdRef.current)
          : false;
        if (!endedById) await endLiveActivityByType("feeding");
        liveActivityIdRef.current = null;
        dispatch({ type: "STOP_TIMER" });
        await FeedingStorageService.clearActiveTimer(babyId);
      },
    });
  }, [activeTimerLocks, activeTimerLocksLoading, selectedBaby, selectedBabyActiveTimer, user?.id]);

  useEffect(
    () => registerForegroundRefreshLoader?.("feedings", () => loadFeedings(true)),
    [loadFeedings, registerForegroundRefreshLoader]
  );

  const startBreastfeeding = useCallback(
    async (
      side: BreastSide,
      requestedStartTime?: Date,
      requestedIdentity?: TimerIdentity
    ): Promise<{ success: boolean; lockedByName?: string }> => {
      if (!selectedBaby) return { success: false };

      const startTime = requestedStartTime ?? new Date();
      const identity = requestedIdentity ?? (await createTimerIdentity());
      let lockState: TimerLockReconciliationState = user?.id
        ? "offline"
        : "accountless";
      if (user?.id) {
        try {
          const lockResult = await acquireTimerLock(
            selectedBaby.id,
            "feeding",
            user.id,
            {
              ...identity,
              side,
              firstSide: side,
              type: "breast",
              leftAccumulatedSeconds: 0,
              rightAccumulatedSeconds: 0,
            },
            requestedStartTime
          );
          if (!lockResult.success) {
            return { success: false, lockedByName: lockResult.lockHolderName };
          }
          lockState = "owned";
        } catch (error) {
          console.error(
            "[FeedingContext] Failed to acquire timer lock (proceeding offline):",
            error
          );
        }
      }

      // The user may have switched to another baby while the lock request
      // was in flight. The timer still starts for its own baby (storage, lock,
      // Live Activity) but must not appear on the newly selected baby's screen.
      if (isBabySelected(selectedBaby.id)) {
        dispatch({
          type: "START_TIMER",
          payload: { startTime, side, lockState, ...identity },
        });
      }

      const activityId = await startTimerLiveActivity(
        "feeding",
        selectedBaby.name,
        side as LiveActivityBreastSide,
        startTime,
        user?.id && lockState === "owned" ? { babyId: selectedBaby.id, timerInstanceId: identity.timerInstanceId, userId: user.id } : undefined
      );
      if (activityId && isBabySelected(selectedBaby.id)) {
        liveActivityIdRef.current = activityId;
      }

      await FeedingStorageService.setActiveTimer(selectedBaby.id, {
        ...identity,
        startedAt: startTime.toISOString(),
        side,
        firstSide: side,
        type: "breast",
        leftAccumulatedSeconds: 0,
        rightAccumulatedSeconds: 0,
        currentSideStartedAt: startTime.toISOString(),
        liveActivityId: activityId ?? undefined,
        lockState,
      });

      return { success: true };
    },
    [isBabySelected, selectedBaby, user?.id]
  );

  const completeBreastfeedingTimer = useCallback(
    async (
      requestedEndTime?: Date,
      discard = false,
      askedTimer?: ActiveTimer
    ): Promise<StoredFeedingEntry | null | true> => {
      const activeTimer = askedTimer ?? state.activeTimer;
      if (!selectedBaby || !activeTimer) return null;
      if (discard && !askedTimer) {
        const lock = getLockForActivity(selectedBaby.id, "feeding");
        if (!isTimerStarter(lock, activeTimer.lockState, user?.id)) return null;
      }
      if (isStoppingRef.current) return null;
      isStoppingRef.current = true;
      stoppingBabyIdRef.current = selectedBaby.id;
      setIsStopping(true);
      stopVersionRef.current++;
      // After a switch to another baby the ref belongs to that baby; this
      // stop ends only the Live Activity it had when it began.
      const stopLiveActivityId = liveActivityIdRef.current;

      const finishTimer = async () => {
        const stopsSelectedBaby = isBabySelected(selectedBaby.id);
        if (stopsSelectedBaby) dispatch({ type: "STOP_TIMER" });
        // Start the durable lock release immediately so its write-ahead
        // intent is persisted before the app can be suspended mid-cleanup.
        const releaseLockPromise = user?.id
          ? releaseTimerLockDurably(
              selectedBaby.id,
              "feeding",
              user.id,
              activeTimer.timerInstanceId,
              activeTimer.startTime.toISOString()
            )
          : null;
        try {
          await FeedingStorageService.clearActiveTimer(selectedBaby.id);
        } catch (error) {
          console.error(
            "[FeedingContext] Failed to clear completed timer snapshot:",
            error
          );
        }
        try {
          const ownLiveActivityId = stopsSelectedBaby
            ? liveActivityIdRef.current
            : stopLiveActivityId;
          const endedById = ownLiveActivityId
            ? await endTimerLiveActivity(ownLiveActivityId)
            : false;
          if (!endedById && stopsSelectedBaby) {
            await endLiveActivityByType("feeding");
          }
          if (stopsSelectedBaby) liveActivityIdRef.current = null;
        } catch (error) {
          console.error(
            "[FeedingContext] Failed to end completed Live Activity:",
            error
          );
        }
        if (releaseLockPromise) {
          try {
            await releaseLockPromise;
          } catch (error) {
            console.error(
              "[FeedingContext] Failed to release timer lock, retry stays queued:",
              error
            );
          }
        }
      };

      try {
        if (discard) {
          await finishTimer();
          return true;
        }
        const adapter = createFeedingTimerAdapter({
          babyId: selectedBaby.id,
          dispatchRestoreTimer: (restoredTimer) => {
            dispatch({ type: "RESTORE_TIMER", payload: restoredTimer });
          },
        });
        const requestedStopTime =
          activeTimer.isPaused && activeTimer.pausedAt
            ? activeTimer.pausedAt
            : (requestedEndTime ?? new Date());
        const completion = await acceptTimerCompletion(
          selectedBaby.id,
          "feeding",
          activeTimer.startTime.toISOString(),
          activeTimer,
          requestedStopTime
        );
        const endTime = new Date(completion.stoppedAt);
        if (
          shouldDiscardActiveSession(
            adapter,
            activeTimer.startTime,
            endTime,
            activeTimer.totalPausedMs
          )
        ) {
          await discardTimerCompletion(completion);
          await finishTimer();
          return null;
        }

        if (completion.status === "completed") {
          const existing = await FeedingStorageService.getFeedingById(
            selectedBaby.id,
            completion.activityId
          );
          await finishTimer();
          return existing;
        }

        const feedingInput = adapter.buildRecord(
          activeTimer.startTime,
          endTime,
          {
            timerInstanceId: activeTimer.timerInstanceId,
            activityId: completion.activityId,
            side: activeTimer.side,
            firstSide: activeTimer.firstSide,
            type: "breast",
            leftAccumulatedSeconds: activeTimer.leftAccumulatedSeconds,
            rightAccumulatedSeconds: activeTimer.rightAccumulatedSeconds,
            currentSideStartedAt:
              activeTimer.currentSideStartedAt.toISOString(),
            isPaused: activeTimer.isPaused,
            totalPausedMs: activeTimer.totalPausedMs,
            lastResumedAt: activeTimer.lastResumedAt?.toISOString(),
            pausedAt: activeTimer.pausedAt?.toISOString(),
          }
        );
        const notes = await TimerNoteStorage.getForEntry(
          "feeding",
          selectedBaby.id
        );
        if (notes) feedingInput.notes = notes;

        let feeding: StoredFeedingEntry;
        try {
          if (user?.householdId && user?.id) {
            console.log(
              "[FeedingContext] stopBreastfeeding: saving to database"
            );
            feeding = await createFeedingInDatabase(feedingInput, user.id, {
              timerInstanceId: completion.timerInstanceId,
              startedAt: completion.startedAt,
            });
          } else {
            console.log(
              "[FeedingContext] stopBreastfeeding: saving to local storage"
            );
            feeding = await FeedingStorageService.addFeeding(feedingInput);
          }
        } catch (saveError) {
          console.error(
            "[FeedingContext] Failed to durably complete timer:",
            saveError
          );
          throw saveError;
        }

        await markTimerCompletionDurable(completion);
        if (isBabySelected(selectedBaby.id)) {
          dispatch({ type: "ADD_FEEDING", payload: feeding });
        }
        await finishTimer();
        return feeding;
      } finally {
        isStoppingRef.current = false;
        stoppingBabyIdRef.current = null;
        setIsStopping(false);
      }
    },
    [isBabySelected, selectedBaby, state.activeTimer, user?.householdId, user?.id, getLockForActivity]
  );

  const discardBreastfeeding = useCallback(
    async (): Promise<boolean> =>
      (await completeBreastfeedingTimer(undefined, true)) === true,
    [completeBreastfeedingTimer]
  );

  const completeRemoteTimer = useCallback(
    async (requestedEndTime?: Date, askedLock?: ServerActiveTimerLock): Promise<StoredFeedingEntry | null> => {
      if (!selectedBaby || !user?.id || !user.householdId) return null;
      const lock = askedLock ?? getLockForActivity(selectedBaby.id, "feeding");
      if (!lock || lock.startedBy === user.id || isStoppingRef.current) return null;
      isStoppingRef.current = true;
      stoppingBabyIdRef.current = selectedBaby.id;
      setIsStopping(true);
      try {
        const adapter = createFeedingTimerAdapter({
          babyId: selectedBaby.id,
          dispatchRestoreTimer: restoredTimer =>
            dispatch({ type: "RESTORE_TIMER", payload: restoredTimer }),
        });
        return await stopRemoteTimerLifecycle({
          adapter,
          babyId: selectedBaby.id,
          userId: user.id,
          lock,
          requestedStopTime: requestedEndTime,
          persistRecord: (input, completion) => createFeedingInDatabase(input, user.id, {
            timerInstanceId: completion.timerInstanceId,
            startedAt: completion.startedAt,
          }),
          dispatchAddRecord: (record) => {
            if (isBabySelected(selectedBaby.id)) {
              dispatch({ type: "ADD_FEEDING", payload: record });
            }
          },
          refreshLocks,
        });
      } finally {
        isStoppingRef.current = false;
        stoppingBabyIdRef.current = null;
        setIsStopping(false);
      }
    },
    [isBabySelected, getLockForActivity, refreshLocks, selectedBaby, user?.householdId, user?.id]
  );

  const { stop: stopBreastfeeding, stopRemote: stopRemoteBreastfeeding } = useLongTimerStop({
    activityType: "feeding",
    babyId: selectedBaby?.id,
    userId: user?.id,
    timer: selectedBabyActiveTimer,
    records: state.feedings,
    getLockForActivity,
    refreshLocks,
    complete: completeBreastfeedingTimer,
    completeRemote: completeRemoteTimer,
  });

  const changeSide = useCallback(
    (side: BreastSide) => {
      if (!state.activeTimer) return;
      if (state.activeTimer.isPaused) return;

      const now = new Date();
      const accumulatedSeconds = Math.floor(
        (now.getTime() - state.activeTimer.currentSideStartedAt.getTime()) /
          1000
      );

      const firstSide = resolveFirstSide(
        state.activeTimer,
        state.activeTimer.startTime
      );

      dispatch({
        type: "UPDATE_TIMER_SIDE",
        payload: { side, accumulatedSeconds, firstSide },
      });

      if (selectedBaby) {
        const prevSide = state.activeTimer.side;
        let leftAccumulated = state.activeTimer.leftAccumulatedSeconds;
        let rightAccumulated = state.activeTimer.rightAccumulatedSeconds;

        if (prevSide === "left") {
          leftAccumulated += accumulatedSeconds;
        } else if (prevSide === "right") {
          rightAccumulated += accumulatedSeconds;
        } else if (prevSide === "both") {
          leftAccumulated += accumulatedSeconds;
          rightAccumulated += accumulatedSeconds;
        }

        FeedingStorageService.setActiveTimer(selectedBaby.id, {
          timerInstanceId: state.activeTimer.timerInstanceId,
          activityId: state.activeTimer.activityId,
          startedAt: state.activeTimer.startTime.toISOString(),
          side,
          firstSide,
          type: "breast",
          leftAccumulatedSeconds: leftAccumulated,
          rightAccumulatedSeconds: rightAccumulated,
          currentSideStartedAt: now.toISOString(),
          liveActivityId: liveActivityIdRef.current ?? undefined,
          isPaused: state.activeTimer.isPaused,
          totalPausedMs: state.activeTimer.totalPausedMs,
          lastResumedAt: state.activeTimer.lastResumedAt?.toISOString(),
          pausedAt: state.activeTimer.pausedAt?.toISOString(),
          lockState: state.activeTimer.lockState,
        });

        if (liveActivityIdRef.current) {
          updateTimerLiveActivity(
            liveActivityIdRef.current,
            side as LiveActivityBreastSide
          );
        }
        if (user?.id) {
          updateTimerData(
            selectedBaby.id,
            "feeding",
            user.id,
            createFeedingTimerAdapter({
              babyId: selectedBaby.id,
              dispatchRestoreTimer: () => {},
            }).timerDataCodec.encode({
              timerInstanceId: state.activeTimer.timerInstanceId,
              activityId: state.activeTimer.activityId,
              side,
              firstSide,
              type: "breast",
              leftAccumulatedSeconds: leftAccumulated,
              rightAccumulatedSeconds: rightAccumulated,
              currentSideStartedAt: now.toISOString(),
              isPaused: state.activeTimer.isPaused,
              pausedAt: state.activeTimer.pausedAt?.toISOString(),
              totalPausedMs: state.activeTimer.totalPausedMs,
              lastResumedAt: state.activeTimer.lastResumedAt?.toISOString(),
            })
          ).catch(async (error) => {
            if (await handleTimerAccessError(error)) return;
            console.error(
              "[FeedingContext] Failed to update timer data:",
              error
            );
          });
        }
      }
    },
    [handleTimerAccessError, selectedBaby, state.activeTimer, user?.id]
  );

  const editBreastfeedingStartTime = useCallback(
    async (startedAt: Date) => {
      if (!selectedBaby || !state.activeTimer) return;
      const activeTimer = state.activeTimer;
      const adapter = createFeedingTimerAdapter({
        babyId: selectedBaby.id,
        dispatchRestoreTimer: (restoredTimer) => {
          dispatch({ type: "RESTORE_TIMER", payload: restoredTimer });
        },
      });
      const {
        leftAccumulatedSeconds,
        rightAccumulatedSeconds,
        currentSideStartedAt,
        firstSide,
      } = moveFeedingTimerStart(activeTimer, activeTimer.startTime, startedAt);

      await editRunningTimerStartTime({
        adapter,
        baby: selectedBaby,
        userId: user?.id,
        activeTimer: {
          timerInstanceId: activeTimer.timerInstanceId,
          activityId: activeTimer.activityId,
          startedAt: activeTimer.startTime.toISOString(),
          side: activeTimer.side,
          firstSide,
          type: "breast",
          leftAccumulatedSeconds,
          rightAccumulatedSeconds,
          currentSideStartedAt: currentSideStartedAt.toISOString(),
          liveActivityId: liveActivityIdRef.current ?? undefined,
          isPaused: activeTimer.isPaused,
          pausedAt: activeTimer.pausedAt?.toISOString(),
          totalPausedMs: activeTimer.totalPausedMs,
          lastResumedAt: activeTimer.lastResumedAt?.toISOString(),
          lockState: activeTimer.lockState,
        },
        payload: {
          timerInstanceId: activeTimer.timerInstanceId,
          activityId: activeTimer.activityId,
          side: activeTimer.side,
          firstSide,
          type: "breast",
          leftAccumulatedSeconds,
          rightAccumulatedSeconds,
          currentSideStartedAt: currentSideStartedAt.toISOString(),
          isPaused: activeTimer.isPaused,
          pausedAt: activeTimer.pausedAt?.toISOString(),
          totalPausedMs: activeTimer.totalPausedMs,
          lastResumedAt: activeTimer.lastResumedAt?.toISOString(),
        },
        startedAt,
        liveActivityIdRef,
        dispatchEditedStart: (nextStart) => {
          dispatch({
            type: "EDIT_TIMER_START",
            payload: {
              startedAt: nextStart,
              currentSideStartedAt,
              leftAccumulatedSeconds,
              rightAccumulatedSeconds,
              firstSide,
            },
          });
        },
      });
      await refreshLocks();
    },
    [refreshLocks, selectedBaby, state.activeTimer, user?.id]
  );

  const pauseBreastfeeding = useCallback(
    async (requestedPauseTime?: Date) => {
      if (!selectedBaby || !state.activeTimer || state.activeTimer.isPaused)
        return;

      const now = requestedPauseTime ?? new Date();
      const accumulatedSeconds = Math.floor(
        (now.getTime() - state.activeTimer.currentSideStartedAt.getTime()) /
          1000
      );

      dispatch({
        type: "PAUSE_TIMER",
        payload: { accumulatedSeconds, pausedAt: now },
      });

      if (liveActivityIdRef.current) {
        await syncTimerLiveActivityPause(liveActivityIdRef.current, "feeding", {
          startTime: state.activeTimer.startTime,
          isPaused: true,
          pausedAt: now,
          totalPausedMs: state.activeTimer.totalPausedMs,
        });
      }

      const prevSide = state.activeTimer.side;
      let leftAccumulated = state.activeTimer.leftAccumulatedSeconds;
      let rightAccumulated = state.activeTimer.rightAccumulatedSeconds;
      if (prevSide === "left") leftAccumulated += accumulatedSeconds;
      else if (prevSide === "right") rightAccumulated += accumulatedSeconds;
      else if (prevSide === "both") {
        leftAccumulated += accumulatedSeconds;
        rightAccumulated += accumulatedSeconds;
      }

      await FeedingStorageService.setActiveTimer(selectedBaby.id, {
        timerInstanceId: state.activeTimer.timerInstanceId,
        activityId: state.activeTimer.activityId,
        startedAt: state.activeTimer.startTime.toISOString(),
        side: state.activeTimer.side,
        firstSide: state.activeTimer.firstSide,
        type: "breast",
        leftAccumulatedSeconds: leftAccumulated,
        rightAccumulatedSeconds: rightAccumulated,
        currentSideStartedAt:
          state.activeTimer.currentSideStartedAt.toISOString(),
        liveActivityId: liveActivityIdRef.current ?? undefined,
        isPaused: true,
        pausedAt: now.toISOString(),
        totalPausedMs: state.activeTimer.totalPausedMs,
        lastResumedAt: state.activeTimer.lastResumedAt?.toISOString(),
        lockState: state.activeTimer.lockState,
      });

      if (user?.id) {
        try {
          const totalElapsed = calculateTimerDurationSeconds(
            state.activeTimer.startTime,
            now,
            state.activeTimer.totalPausedMs,
            "feeding"
          );
          await updateTimerData(selectedBaby.id, "feeding", user.id, {
            timerInstanceId: state.activeTimer.timerInstanceId,
            activityId: state.activeTimer.activityId,
            isPaused: true,
            pausedAt: now.toISOString(),
            accumulatedSeconds: totalElapsed,
            totalPausedMs: state.activeTimer.totalPausedMs,
            lastResumedAt: state.activeTimer.lastResumedAt?.toISOString(),
            side: state.activeTimer.side,
            firstSide: state.activeTimer.firstSide,
            type: "breast",
            leftAccumulatedSeconds: leftAccumulated,
            rightAccumulatedSeconds: rightAccumulated,
            currentSideStartedAt:
              state.activeTimer.currentSideStartedAt.toISOString(),
          });
        } catch (error) {
          if (await handleTimerAccessError(error)) return;
          console.error("[FeedingContext] Failed to update timer data:", error);
        }
      }
    },
    [handleTimerAccessError, selectedBaby, state.activeTimer, user?.id]
  );

  const resumeBreastfeeding = useCallback(
    async (requestedResumeTime?: Date, widgetPauseDurationMs?: number) => {
      if (!selectedBaby || !state.activeTimer) return;

      if (
        !state.activeTimer.isPaused &&
        requestedResumeTime &&
        state.activeTimer.lastResumedAt &&
        (requestedResumeTime <= state.activeTimer.lastResumedAt ||
          (widgetPauseDurationMs !== undefined &&
            requestedResumeTime.getTime() - widgetPauseDurationMs <
              state.activeTimer.lastResumedAt.getTime()))
      )
        return;

      const requestedAt = requestedResumeTime ?? new Date();
      const now =
        state.activeTimer.pausedAt && requestedAt < state.activeTimer.pausedAt
          ? state.activeTimer.pausedAt
          : requestedAt;
      if (
        !state.activeTimer.isPaused &&
        !(widgetPauseDurationMs && widgetPauseDurationMs > 0)
      )
        return;
      const pauseDuration = Math.max(
        0,
        state.activeTimer.pausedAt
          ? now.getTime() - state.activeTimer.pausedAt.getTime()
          : (widgetPauseDurationMs ?? 0)
      );
      const newTotalPausedMs = state.activeTimer.totalPausedMs + pauseDuration;

      let leftAccumulated = state.activeTimer.leftAccumulatedSeconds;
      let rightAccumulated = state.activeTimer.rightAccumulatedSeconds;
      if (!state.activeTimer.isPaused) {
        const secondsBeforePause = Math.max(
          0,
          Math.floor(
            (now.getTime() -
              pauseDuration -
              state.activeTimer.currentSideStartedAt.getTime()) /
              1000
          )
        );
        if (
          state.activeTimer.side === "left" ||
          state.activeTimer.side === "both"
        )
          leftAccumulated += secondsBeforePause;
        if (
          state.activeTimer.side === "right" ||
          state.activeTimer.side === "both"
        )
          rightAccumulated += secondsBeforePause;
      }

      dispatch({
        type: "RESUME_TIMER",
        payload: {
          resumedAt: now,
          totalPausedMs: newTotalPausedMs,
          leftAccumulatedSeconds: leftAccumulated,
          rightAccumulatedSeconds: rightAccumulated,
        },
      });

      if (liveActivityIdRef.current) {
        await syncTimerLiveActivityPause(
          liveActivityIdRef.current,
          "feeding",
          {
            startTime: state.activeTimer.startTime,
            isPaused: false,
            totalPausedMs: newTotalPausedMs,
          },
          now
        );
      }

      await FeedingStorageService.setActiveTimer(selectedBaby.id, {
        timerInstanceId: state.activeTimer.timerInstanceId,
        activityId: state.activeTimer.activityId,
        startedAt: state.activeTimer.startTime.toISOString(),
        side: state.activeTimer.side,
        firstSide: state.activeTimer.firstSide,
        type: "breast",
        leftAccumulatedSeconds: leftAccumulated,
        rightAccumulatedSeconds: rightAccumulated,
        currentSideStartedAt: now.toISOString(),
        liveActivityId: liveActivityIdRef.current ?? undefined,
        isPaused: false,
        totalPausedMs: newTotalPausedMs,
        lastResumedAt: now.toISOString(),
        lockState: state.activeTimer.lockState,
      });

      if (user?.id) {
        try {
          const activeElapsedSeconds = calculateTimerDurationSeconds(
            state.activeTimer.startTime,
            now,
            newTotalPausedMs,
            "feeding"
          );
          await updateTimerData(selectedBaby.id, "feeding", user.id, {
            timerInstanceId: state.activeTimer.timerInstanceId,
            activityId: state.activeTimer.activityId,
            isPaused: false,
            totalPausedMs: newTotalPausedMs,
            lastResumedAt: now.toISOString(),
            side: state.activeTimer.side,
            firstSide: state.activeTimer.firstSide,
            type: "breast",
            leftAccumulatedSeconds: leftAccumulated,
            rightAccumulatedSeconds: rightAccumulated,
            currentSideStartedAt: now.toISOString(),
            effectiveStartTime: state.activeTimer.startTime.toISOString(),
            accumulatedSeconds: activeElapsedSeconds,
          });
        } catch (error) {
          if (await handleTimerAccessError(error)) return;
          console.error("[FeedingContext] Failed to update timer data:", error);
        }
      }
    },
    [handleTimerAccessError, selectedBaby, state.activeTimer, user?.id]
  );

  const addFeeding = useCallback(
    async (input: CreateFeedingInput): Promise<StoredFeedingEntry> => {
      let feeding: StoredFeedingEntry;

      if (user?.householdId && user?.id) {
        feeding = await createFeedingInDatabase(input, user.id);
      } else {
        feeding = await FeedingStorageService.addFeeding(input);
      }

      dispatch({ type: "ADD_FEEDING", payload: feeding });
      return feeding;
    },
    [user?.householdId, user?.id]
  );

  const updateFeeding = useCallback(
    async (
      feedingId: string,
      input: UpdateFeedingInput
    ): Promise<StoredFeedingEntry | null> => {
      if (!selectedBaby) return null;

      let updated: StoredFeedingEntry | null;

      if (user?.householdId) {
        updated = await updateFeedingInDatabase(
          selectedBaby.id,
          feedingId,
          input
        );
      } else {
        updated = await FeedingStorageService.updateFeeding(
          selectedBaby.id,
          feedingId,
          input
        );
      }

      if (updated) {
        dispatch({ type: "UPDATE_FEEDING", payload: updated });
      }
      return updated;
    },
    [selectedBaby, user?.householdId]
  );

  const deleteFeeding = useCallback(
    async (feedingId: string): Promise<boolean> => {
      if (!selectedBaby) return false;

      let result: boolean;

      if (user?.householdId) {
        result = await deleteFeedingFromDatabase(selectedBaby.id, feedingId);
      } else {
        result = await FeedingStorageService.deleteFeeding(
          selectedBaby.id,
          feedingId
        );
      }

      if (result) {
        dispatch({ type: "DELETE_FEEDING", payload: feedingId });
      }
      return result;
    },
    [selectedBaby, user?.householdId]
  );

  const getLastFeeding = useCallback((): StoredFeedingEntry | null => {
    if (state.feedings.length === 0) return null;

    const sorted = [...state.feedings].sort(
      (a, b) =>
        new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
    return sorted[0];
  }, [state.feedings]);

  const suggestedSide: BreastSide = state.lastBreastSide ?? "left";

  const value: FeedingContextValue = useMemo(
    () => ({
      ...shownState,
      activeTimer: selectedBabyActiveTimer,
      babyBinding,
      isStopping,
      startBreastfeeding,
      stopBreastfeeding,
      discardBreastfeeding,
      stopRemoteBreastfeeding,
      editBreastfeedingStartTime,
      changeSide,
      pauseBreastfeeding,
      resumeBreastfeeding,
      suggestedSide,
      addFeeding,
      updateFeeding,
      deleteFeeding,
      refreshFeedings: loadFeedings,
      loadFeedingRange,
      getFeedingRangeStatus,
      getLastFeeding,
    }),
    [
      shownState,
      selectedBabyActiveTimer,
      babyBinding,
      isStopping,
      startBreastfeeding,
      stopBreastfeeding,
      discardBreastfeeding,
      stopRemoteBreastfeeding,
      editBreastfeedingStartTime,
      changeSide,
      pauseBreastfeeding,
      resumeBreastfeeding,
      suggestedSide,
      addFeeding,
      updateFeeding,
      deleteFeeding,
      loadFeedings,
      loadFeedingRange,
      getFeedingRangeStatus,
      getLastFeeding,
    ]
  );

  return (
    <FeedingContext.Provider value={value}>{children}</FeedingContext.Provider>
  );
}

export function useFeeding(): FeedingContextValue {
  const context = useContext(FeedingContext);
  if (!context) {
    throw new Error("useFeeding must be used within a FeedingProvider");
  }
  return context;
}

export function transformFeedingFromRemote(
  data: Record<string, unknown>
): StoredFeedingEntry {
  return {
    id: data.id as string,
    babyId: data.baby_id as string,
    type: data.type as FeedingType,
    side: data.side as BreastSide | undefined,
    lastFinishedSide: data.last_finished_side as BreastSide | undefined,
    startedAt: data.started_at as string,
    endedAt: data.ended_at as string | undefined,
    durationSeconds: data.duration_seconds as number | undefined,
    pausedSeconds: (data.paused_seconds as number | null | undefined) ?? 0,
    leftDurationSeconds: data.left_duration_seconds as number | undefined,
    rightDurationSeconds: data.right_duration_seconds as number | undefined,
    amountMl: data.amount_ml as number | undefined,
    contentType: data.content_type as BottleContentType | undefined,
    foodType: data.food_type as string | undefined,
    amount: data.solid_amount as SolidAmount | undefined,
    reaction: data.reaction as SolidReaction | undefined,
    notes: data.notes as string | undefined,
    loggedBy: data.logged_by as string | undefined,
    createdAt: (data.created_at as string) || new Date().toISOString(),
    updatedAt: (data.updated_at as string) || new Date().toISOString(),
  };
}
