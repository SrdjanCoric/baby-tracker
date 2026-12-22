import type { TimerActivityType } from "@/services/active-timer-service";
import type { LongTimer } from "@/utils/long-timer";

/** The parent left the question: the timer keeps running and nothing is saved. */
export const TIMER_KEPT = "kept" as const;
export type TimerKept = typeof TIMER_KEPT;

export type LongTimerAnswer =
  | { type: "end"; endTime: Date }
  | { type: "correct" }
  | { type: "discard" }
  /** The other parent answered first and their entry has arrived. */
  | { type: "savedElsewhere" };

export interface LongTimerQuestion {
  timerInstanceId: string;
  /** The entry every phone would save for this timer. */
  activityId: string;
  activityType: TimerActivityType;
  babyId: string;
  timer: LongTimer;
  stoppedAt: Date;
  /**
   * The timer was already stopped somewhere that could not ask. It must not
   * look as if it is still running, so the question cannot be put off.
   */
  stoppedElsewhere: boolean;
  /** Entries of the same type, to warn about an overlap. */
  getRecords(): readonly unknown[];
  /** Saves or discards. Throws when nothing was settled. */
  apply(answer: LongTimerAnswer): Promise<void>;
  /** Called once when the question closes without an answer. */
  onLeft(): void;
}

export interface OpenLongTimerQuestion extends LongTimerQuestion {
  isAnswering: boolean;
  hasFailed: boolean;
}

let questions: readonly OpenLongTimerQuestion[] = [];
const listeners = new Set<() => void>();
const closedListeners = new Set<() => void>();

function setQuestions(next: readonly OpenLongTimerQuestion[]): void {
  questions = next;
  listeners.forEach(listener => listener());
}

function find(timerInstanceId: string): OpenLongTimerQuestion | undefined {
  return questions.find(
    question => question.timerInstanceId === timerInstanceId
  );
}

function update(
  timerInstanceId: string,
  change: Partial<OpenLongTimerQuestion>
): void {
  setQuestions(
    questions.map(question =>
      question.timerInstanceId === timerInstanceId
        ? { ...question, ...change }
        : question
    )
  );
}

function remove(timerInstanceId: string): void {
  setQuestions(
    questions.filter(question => question.timerInstanceId !== timerInstanceId)
  );
}

export function subscribeLongTimerQuestions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Runs when a stop waiting outside the app may be able to go on. */
export function subscribeLongTimerQuestionClosed(
  listener: () => void
): () => void {
  closedListeners.add(listener);
  return () => closedListeners.delete(listener);
}

export function getCurrentLongTimerQuestion(): OpenLongTimerQuestion | null {
  return questions[0] ?? null;
}

export function isLongTimerQuestionOpen(timerInstanceId: string): boolean {
  return find(timerInstanceId) !== undefined;
}

export function findSavedLongTimerQuestion(
  activityType: TimerActivityType,
  records: ReadonlyArray<{ id: string }>
): OpenLongTimerQuestion | undefined {
  return questions.find(
    question =>
      question.activityType === activityType &&
      !question.isAnswering &&
      records.some(record => record.id === question.activityId)
  );
}

/** True while a timer stopped elsewhere waits for the parent to answer. */
export function isStoppedLongTimer(timerInstanceId: string | undefined): boolean {
  return Boolean(timerInstanceId && find(timerInstanceId)?.stoppedElsewhere);
}

/** Opens the question unless the same timer is already being asked about. */
export function openLongTimerQuestion(question: LongTimerQuestion): boolean {
  if (find(question.timerInstanceId)) return false;
  setQuestions([
    ...questions,
    { ...question, isAnswering: false, hasFailed: false },
  ]);
  return true;
}

export async function answerLongTimerQuestion(
  timerInstanceId: string,
  answer: LongTimerAnswer
): Promise<void> {
  const question = find(timerInstanceId);
  if (!question || question.isAnswering) return;
  update(timerInstanceId, { isAnswering: true });
  try {
    await question.apply(answer);
  } catch (error) {
    update(timerInstanceId, { isAnswering: false, hasFailed: true });
    throw error;
  }
  remove(timerInstanceId);
  closedListeners.forEach(listener => listener());
}

/** Closes the question with nothing saved, discarded or stopped. */
export function leaveLongTimerQuestion(timerInstanceId: string): void {
  const question = find(timerInstanceId);
  if (!question || question.isAnswering) return;
  remove(timerInstanceId);
  question.onLeft();
  // A stop from outside would only ask again at once.
  if (!question.stoppedElsewhere) {
    closedListeners.forEach(listener => listener());
  }
}

/** The baby changed or the account signed out, so the answer has no owner. */
export function closeLongTimerQuestions(
  activityType: TimerActivityType,
  babyId: string
): void {
  const closing = questions.filter(
    question =>
      question.activityType === activityType && question.babyId === babyId
  );
  if (closing.length === 0) return;
  setQuestions(questions.filter(question => !closing.includes(question)));
  closing.forEach(question => question.onLeft());
}
