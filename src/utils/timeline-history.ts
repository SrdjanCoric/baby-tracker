// Entries can predate the birth date, for example pumping before birth, so the timeline
// keeps loading for this long before it.
export const HISTORY_DAYS_BEFORE_BIRTH = 90;
// The timeline stops reading older two-week windows after this many in a row found
// nothing, until the user scrolls again.
export const MAX_EMPTY_HISTORY_STEPS = 4;
// Without a birth date, the timeline loads at most this far back.
export const HISTORY_YEARS_WITHOUT_BIRTH_DATE = 3;

function parseLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The oldest day the timeline keeps loading history for. Without this limit, a baby whose
 * entries fit on one screen keeps asking for older history forever, because the end of the
 * list is always in view.
 */
export function getEarliestTimelineHistoryDate(birthDate: string | null | undefined, now: Date): Date {
  const birth = birthDate ? parseLocalDate(birthDate) : null;
  if (birth) {
    const earliest = new Date(birth);
    earliest.setDate(earliest.getDate() - HISTORY_DAYS_BEFORE_BIRTH);
    return earliest;
  }
  const earliest = new Date(now);
  earliest.setHours(0, 0, 0, 0);
  earliest.setFullYear(earliest.getFullYear() - HISTORY_YEARS_WITHOUT_BIRTH_DATE);
  return earliest;
}
