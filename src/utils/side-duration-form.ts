import type { BreastSide } from "@/constants/activities";
import { parseWholeMinutes, wholeMinutes, wholeMinutesText } from "@/validators/side-minutes";

export interface StoredSideDuration {
  side: BreastSide;
  durationSeconds: number;
  leftDurationSeconds?: number | null;
  rightDurationSeconds?: number | null;
  lastFinishedSide?: BreastSide;
}

export interface SideDurationForm {
  bothAtOnce: boolean;
  durationText: string;
  leftText: string;
  rightText: string;
}

export interface ResolvedSideDuration {
  changed: boolean;
  sidesChanged: boolean;
  durationSeconds: number | undefined;
  side: BreastSide;
  leftSeconds: number | undefined;
  rightSeconds: number | undefined;
}

// "Both" also marks sides used one after the other, so only a feed where each side ran the whole time is "at once".
function startsBothAtOnce(entry: StoredSideDuration): boolean {
  if (entry.side !== "both") return false;
  const left = entry.leftDurationSeconds ?? 0;
  const right = entry.rightDurationSeconds ?? 0;
  if (left === 0 && right === 0) return true;
  const minutes = wholeMinutes(entry.durationSeconds);
  return wholeMinutes(left) === minutes && wholeMinutes(right) === minutes;
}

export function initialSideDurationForm(entry: StoredSideDuration): SideDurationForm {
  const durationText = String(Math.floor(entry.durationSeconds / 60));
  if (startsBothAtOnce(entry)) {
    return { bothAtOnce: true, durationText, leftText: "", rightText: "" };
  }
  const hasSides = Boolean(entry.leftDurationSeconds || entry.rightDurationSeconds);
  return {
    bothAtOnce: false,
    durationText,
    leftText: hasSides
      ? wholeMinutesText(entry.leftDurationSeconds ?? undefined)
      : entry.side === "left" ? durationText : "",
    rightText: hasSides
      ? wholeMinutesText(entry.rightDurationSeconds ?? undefined)
      : entry.side === "right" ? durationText : "",
  };
}

// Switching never changes the total: it moves onto Left, or becomes the one Duration.
export function toggleBothSidesAtOnce(form: SideDurationForm): SideDurationForm {
  if (form.bothAtOnce) {
    return { ...form, bothAtOnce: false, leftText: form.durationText, rightText: "" };
  }
  const total = (parseWholeMinutes(form.leftText) ?? 0) + (parseWholeMinutes(form.rightText) ?? 0);
  return { ...form, bothAtOnce: true, durationText: total > 0 ? String(total) : "" };
}

function separateSide(
  entry: StoredSideDuration,
  leftSeconds: number,
  rightSeconds: number
): BreastSide {
  if (leftSeconds > 0 && rightSeconds > 0) {
    if (entry.lastFinishedSide && entry.lastFinishedSide !== "both") return entry.lastFinishedSide;
    if (entry.side !== "both") return entry.side;
    return leftSeconds >= rightSeconds ? "left" : "right";
  }
  return rightSeconds > 0 ? "right" : "left";
}

export function resolveSideDurationForm(
  entry: StoredSideDuration,
  initial: SideDurationForm,
  form: SideDurationForm
): ResolvedSideDuration {
  const switched = form.bothAtOnce !== initial.bothAtOnce;
  const edited = (key: "durationText" | "leftText" | "rightText") =>
    switched || parseWholeMinutes(form[key]) !== parseWholeMinutes(initial[key]);
  // Untouched values keep their exact stored seconds rather than the whole minutes shown.
  const unchanged: ResolvedSideDuration = {
    changed: false,
    sidesChanged: false,
    durationSeconds: entry.durationSeconds,
    side: entry.side,
    leftSeconds: entry.leftDurationSeconds ?? undefined,
    rightSeconds: entry.rightDurationSeconds ?? undefined,
  };

  if (form.bothAtOnce) {
    if (!edited("durationText")) return unchanged;
    const minutes = parseWholeMinutes(form.durationText);
    const durationSeconds = minutes === undefined ? undefined : minutes * 60;
    return {
      changed: true,
      sidesChanged: true,
      durationSeconds,
      side: "both",
      leftSeconds: durationSeconds,
      rightSeconds: durationSeconds,
    };
  }

  const leftEdited = edited("leftText");
  const rightEdited = edited("rightText");
  if (!leftEdited && !rightEdited) return unchanged;
  const sideSeconds = (key: "leftText" | "rightText", stored: number | null | undefined, wasEdited: boolean) =>
    wasEdited || stored == null
      ? (parseWholeMinutes(form[key]) ?? 0) * 60
      : stored;
  const leftSeconds = sideSeconds("leftText", entry.leftDurationSeconds, leftEdited);
  const rightSeconds = sideSeconds("rightText", entry.rightDurationSeconds, rightEdited);
  return {
    changed: true,
    sidesChanged: true,
    durationSeconds: leftSeconds + rightSeconds,
    side: separateSide(entry, leftSeconds, rightSeconds),
    leftSeconds,
    rightSeconds,
  };
}

// A new entry starts blank, so whatever has been typed is the whole entry.
export function resolveNewSideDurationForm(form: SideDurationForm): ResolvedSideDuration {
  return resolveSideDurationForm(
    { side: "both", durationSeconds: 0 },
    { bothAtOnce: form.bothAtOnce, durationText: "", leftText: "", rightText: "" },
    form
  );
}
