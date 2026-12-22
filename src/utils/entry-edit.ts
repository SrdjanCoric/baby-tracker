type EmptyToNull<T> = Exclude<T, undefined | ""> | null;

/**
 * What an edit sends for one field: undefined when it still matches the stored value, so it stays
 * exactly as it was, and null when the parent emptied it.
 */
export function editedField<T extends string | number>(
  stored: T | null | undefined,
  edited: T | null | undefined
): EmptyToNull<T> | undefined {
  const next = (edited === "" ? null : (edited ?? null)) as EmptyToNull<T>;
  const previous = stored === "" ? null : (stored ?? null);
  return next === previous ? undefined : next;
}

/** Apply an edit to a stored entry: undefined keeps the stored value, null empties it. */
export function applyEntryEdit<T extends object>(entry: T, edit: object): T {
  const changes = Object.entries(edit)
    .filter(([, value]) => value !== undefined)
    .map(([field, value]) => [field, value ?? undefined]);
  return { ...entry, ...Object.fromEntries(changes) };
}
