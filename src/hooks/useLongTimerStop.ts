import { useCallback, useEffect, useRef } from "react";
import type {
  ActiveTimerLock,
  TimerActivityType,
} from "@/services/active-timer-service";
import { releaseTimerLockDurably } from "@/services/active-timer-service";
import { endLiveActivityByType } from "@/services/live-activity-service";
import {
  answerLongTimerQuestion,
  closeLongTimerQuestions,
  findSavedLongTimerQuestion,
  openLongTimerQuestion,
  TIMER_KEPT,
  type LongTimerAnswer,
  type TimerKept,
} from "@/services/long-timer-questions";
import {
  acceptConfirmedTimerCompletion,
  acceptTimerCompletion,
  deriveTimerActivityId,
  discardTimerCompletion,
  getTimerCompletion,
  markTimerCompletionDurable,
  resolveTimerIdentity,
  type TimerIdentity,
} from "@/services/timer-completion-service";
import { showTimerConflictNotice } from "@/services/timer-conflict-notice";
import type { TimerLockReconciliationState } from "@/services/timer-lock-reconciliation";
import {
  endTimerAt,
  getTimerStopTime,
  mustAskBeforeSaving,
  type LongTimer,
} from "@/utils/long-timer";

type StoppableTimer = LongTimer &
  TimerIdentity & { lockState: TimerLockReconciliationState };

interface LongTimerStopOptions<
  TTimer extends StoppableTimer,
  TRecord extends { id: string },
  TArgs extends unknown[],
> {
  activityType: TimerActivityType;
  babyId: string | undefined;
  userId: string | undefined;
  timer: TTimer | null;
  records: readonly TRecord[];
  getLockForActivity(
    babyId: string,
    activityType: TimerActivityType
  ): ActiveTimerLock | null;
  refreshLocks(): Promise<unknown> | unknown;
  /** The ordinary stop. A passed timer is used instead of the running one. */
  complete(
    requestedEnd: Date | undefined,
    discard: boolean,
    timer: TTimer | undefined,
    ...args: TArgs
  ): Promise<TRecord | null | true>;
  /** The ordinary stop of a timer the other parent started. */
  completeRemote(
    requestedEnd: Date | undefined,
    lock?: ActiveTimerLock
  ): Promise<TRecord | null>;
}

function readDate(value: unknown): Date | undefined {
  if (typeof value !== "string") return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function readTimerFromLock(lock: ActiveTimerLock): LongTimer {
  const data = lock.timerData ?? {};
  const seconds = (value: unknown) => (typeof value === "number" ? value : 0);
  const { side } = data;
  return {
    startTime: new Date(lock.startedAt),
    isPaused: data.isPaused === true,
    pausedAt: readDate(data.pausedAt),
    totalPausedMs: seconds(data.totalPausedMs),
    lastResumedAt: readDate(data.lastResumedAt),
    ...(side === "left" || side === "right" || side === "both"
      ? {
          side,
          leftAccumulatedSeconds: seconds(data.leftAccumulatedSeconds),
          rightAccumulatedSeconds: seconds(data.rightAccumulatedSeconds),
          currentSideStartedAt: readDate(data.currentSideStartedAt),
        }
      : {}),
  };
}

function endLockAt(
  lock: ActiveTimerLock,
  timer: LongTimer,
  end: Date,
  stoppedAt: Date
): ActiveTimerLock {
  const ended = endTimerAt(timer, end, stoppedAt);
  return {
    ...lock,
    timerData: {
      ...lock.timerData,
      isPaused: true,
      pausedAt: end.toISOString(),
      totalPausedMs: ended.totalPausedMs,
      ...(ended.side
        ? {
            side: ended.side,
            leftAccumulatedSeconds: ended.leftAccumulatedSeconds,
            rightAccumulatedSeconds: ended.rightAccumulatedSeconds,
          }
        : {}),
    },
  };
}

/**
 * Wraps the ordinary stops of one activity so a timer that ran suspiciously
 * long asks the parent first. Shorter timers go straight through.
 */
export function useLongTimerStop<
  TTimer extends StoppableTimer,
  TRecord extends { id: string },
  TArgs extends unknown[],
>(options: LongTimerStopOptions<TTimer, TRecord, TArgs>) {
  const latest = useRef(options);
  latest.current = options;
  const {
    activityType,
    babyId,
    userId,
    timer,
    records,
    getLockForActivity,
    complete,
    completeRemote,
  } = options;

  const settleIfSavedElsewhere = useCallback(() => {
    const saved = findSavedLongTimerQuestion(
      activityType,
      latest.current.records
    );
    if (!saved) return;
    answerLongTimerQuestion(saved.timerInstanceId, {
      type: "savedElsewhere",
    }).catch(error => {
      console.error("[LongTimerStop] Failed to clear a saved timer:", error);
    });
  }, [activityType]);

  const askAbout = useCallback(
    async (question: {
      babyId: string;
      identity: TimerIdentity;
      startedAt: string;
      timer: LongTimer;
      stoppedAt: Date;
      stoppedElsewhere: boolean;
      save(end: Date): Promise<TRecord | null>;
      discard(): Promise<unknown>;
      /** Clears the timer once its entry exists. */
      clear(): Promise<unknown>;
    }): Promise<TRecord | null | TimerKept> => {
      const { identity, startedAt, stoppedAt } = question;
      const activityId = await deriveTimerActivityId(identity.timerInstanceId);
      if (latest.current.babyId !== question.babyId) return TIMER_KEPT;
      return new Promise(resolve => {
        const apply = async (answer: LongTimerAnswer) => {
          if (answer.type === "discard" || answer.type === "savedElsewhere") {
            const completion = await acceptTimerCompletion(
              question.babyId,
              activityType,
              startedAt,
              identity,
              stoppedAt
            );
            // Settled first, so a closed app cannot bring the timer back.
            if (completion.status === "pending") {
              await (answer.type === "discard"
                ? discardTimerCompletion(completion)
                : markTimerCompletionDurable(completion));
            }
            await (answer.type === "discard"
              ? question.discard()
              : question.clear());
            resolve(null);
            return;
          }

          const end = answer.type === "end" ? answer.endTime : stoppedAt;
          await acceptConfirmedTimerCompletion(
            question.babyId,
            activityType,
            startedAt,
            identity,
            end
          );
          const record = await question.save(end);
          if (!record) {
            const completion = await getTimerCompletion(
              question.babyId,
              activityType,
              identity.timerInstanceId
            );
            if (!completion || completion.status === "pending") {
              throw new Error("The long timer was not saved");
            }
          }
          resolve(record);
        };
        const opened = openLongTimerQuestion({
          timerInstanceId: identity.timerInstanceId,
          activityId,
          activityType,
          babyId: question.babyId,
          timer: question.timer,
          stoppedAt,
          stoppedElsewhere: question.stoppedElsewhere,
          getRecords: () => latest.current.records,
          apply,
          onLeft: () => resolve(TIMER_KEPT),
        });
        if (!opened) {
          resolve(TIMER_KEPT);
          return;
        }
        if (question.stoppedElsewhere) {
          void endLiveActivityByType(
            activityType === "tummy_time" ? "tummyTime" : activityType
          );
        }
        settleIfSavedElsewhere();
      });
    },
    [activityType, settleIfSavedElsewhere]
  );

  /**
   * Where a stop that has to ask stands: already settled, or an earlier stop
   * whose save failed and whose end still counts.
   */
  const findStopTime = useCallback(
    async (
      forBabyId: string,
      identity: TimerIdentity,
      stoppedAt: Date
    ): Promise<Date | null> => {
      const completion = await getTimerCompletion(
        forBabyId,
        activityType,
        identity.timerInstanceId
      );
      if (!completion) return stoppedAt;
      return completion.status === "pending"
        ? new Date(completion.stoppedAt)
        : null;
    },
    [activityType]
  );

  const stop = useCallback(
    async (
      requestedEnd: Date | undefined,
      ...args: TArgs
    ): Promise<TRecord | null | TimerKept> => {
      const stopNow = async () => {
        const result = await complete(requestedEnd, false, undefined, ...args);
        return result === true ? null : result;
      };
      if (!babyId || !timer) return stopNow();
      const running = timer;
      const requestedStop = getTimerStopTime(running, requestedEnd);
      if (!mustAskBeforeSaving(activityType, running, requestedStop)) {
        return stopNow();
      }

      const stoppedAt = await findStopTime(babyId, running, requestedStop);
      if (!stoppedAt) return stopNow();
      // The answer comes later, so it needs the newest version of the stop.
      const finish = async (end: Date, ended: TTimer) => {
        const result = await latest.current.complete(end, false, ended, ...args);
        return result === true ? null : result;
      };
      const save = (end: Date) => finish(end, endTimerAt(running, end, stoppedAt));
      if (!mustAskBeforeSaving(activityType, running, stoppedAt)) {
        return save(stoppedAt);
      }

      // Only stops from the widget, Lock Screen or Watch bring their own time.
      const stoppedElsewhere =
        requestedEnd !== undefined || running.lockState === "conflicted";
      const asked = askAbout({
        babyId,
        identity: running,
        startedAt: running.startTime.toISOString(),
        timer: running,
        stoppedAt,
        stoppedElsewhere,
        save: async end => {
          const record = await save(end);
          if (record && running.lockState === "conflicted") {
            showTimerConflictNotice(
              latest.current.getLockForActivity(babyId, activityType)
                ?.startedByName
            );
          }
          return record;
        },
        discard: async () => {
          const cleared = await latest.current.complete(
            undefined,
            true,
            running,
            ...args
          );
          if (!cleared) throw new Error("The long timer was not cleared");
        },
        clear: () => finish(stoppedAt, running),
      });
      // Nobody waits for that answer: the queued stop stays until it is settled.
      return stoppedElsewhere ? null : asked;
    },
    [activityType, askAbout, babyId, complete, findStopTime, timer]
  );

  const stopRemote = useCallback(
    async (requestedEnd?: Date): Promise<TRecord | null | TimerKept> => {
      const lock = babyId ? getLockForActivity(babyId, activityType) : null;
      if (!babyId || !userId || !lock || lock.startedBy === userId) {
        return completeRemote(requestedEnd);
      }
      const running = readTimerFromLock(lock);
      const requestedStop = getTimerStopTime(running, requestedEnd);
      if (!mustAskBeforeSaving(activityType, running, requestedStop)) {
        return completeRemote(requestedEnd);
      }

      const identity = await resolveTimerIdentity(
        babyId,
        activityType,
        lock.startedAt,
        lock.timerData
      );
      const stoppedAt = await findStopTime(babyId, identity, requestedStop);
      if (!stoppedAt) return completeRemote(requestedEnd);
      const save = (end: Date) =>
        latest.current.completeRemote(
          end,
          endLockAt(lock, running, end, stoppedAt)
        );
      if (!mustAskBeforeSaving(activityType, running, stoppedAt)) {
        return save(stoppedAt);
      }

      const stoppedElsewhere = requestedEnd !== undefined;
      const asked = askAbout({
        babyId,
        identity,
        startedAt: lock.startedAt,
        timer: running,
        stoppedAt,
        stoppedElsewhere,
        save,
        discard: async () => {
          await releaseTimerLockDurably(
            babyId,
            activityType,
            userId,
            identity.timerInstanceId,
            lock.startedAt
          ).catch(error => {
            console.error("[LongTimerStop] Lock release stays queued:", error);
          });
          await latest.current.refreshLocks();
        },
        clear: async () => latest.current.refreshLocks(),
      });
      return stoppedElsewhere ? null : asked;
    },
    [
      activityType,
      askAbout,
      babyId,
      completeRemote,
      findStopTime,
      getLockForActivity,
      userId,
    ]
  );

  useEffect(settleIfSavedElsewhere, [records, settleIfSavedElsewhere]);

  // The other parent's timer connected first, so this one has to end. A long
  // one is left for this question instead of being saved at once.
  const conflictedTimerId =
    timer?.lockState === "conflicted" ? timer.timerInstanceId : null;
  const latestStop = useRef(stop);
  latestStop.current = stop;
  useEffect(() => {
    if (!conflictedTimerId) return;
    latestStop.current(undefined, ...([] as unknown as TArgs)).catch(error => {
      console.error("[LongTimerStop] Failed to ask about a timer:", error);
    });
  }, [conflictedTimerId]);

  useEffect(() => {
    if (!babyId) return;
    return () => closeLongTimerQuestions(activityType, babyId);
  }, [activityType, babyId]);

  return { stop, stopRemote };
}
