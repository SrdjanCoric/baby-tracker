import { useMemo, useState } from "react";

/**
 * The entry as it was when its edit screen opened. Comparing the form with this, rather than with
 * the live entry, keeps a change another caregiver syncs meanwhile from looking like an edit here.
 */
export function useOpenedEntry<T extends { id: string }>(
  entries: readonly T[],
  id: string | undefined
): T | null {
  const live = useMemo(() => entries.find((entry) => entry.id === id) ?? null, [entries, id]);
  const [opened, setOpened] = useState(live);
  if (!live) return null;
  if (opened?.id === live.id) return opened;
  setOpened(live);
  return live;
}
