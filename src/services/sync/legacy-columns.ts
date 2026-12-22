import { compareClocks, EMPTY_CLOCK, type FieldClocks } from "./crdt";

// Up to 4.12.13 the app sent a solid feed's amount as `amount`, which the server ignores.
// Such writes can still wait in the offline queue or sit in this phone's record shadows.
const RENAMED_COLUMNS: Record<string, Record<string, string>> = {
  feedings: { amount: "solid_amount" },
};

/** Move values stored under an old column name, and their clocks, to the server's name. */
export function renameLegacyColumns(
  table: string,
  record: Record<string, unknown>,
  clocks: FieldClocks
): { record: Record<string, unknown>; clocks: FieldClocks } {
  const renamed = { record: { ...record }, clocks: { ...clocks } };
  for (const [oldName, name] of Object.entries(RENAMED_COLUMNS[table] ?? {})) {
    const { [oldName]: value, ...fields } = renamed.record;
    const { [oldName]: clock, ...otherClocks } = renamed.clocks;
    const isNewer =
      fields[name] === undefined || 
      compareClocks(clock ?? EMPTY_CLOCK, otherClocks[name] ?? EMPTY_CLOCK) > 0;
    renamed.record = fields;
    renamed.clocks = otherClocks;
    if (value === undefined || !isNewer) continue;
    fields[name] = value;
    if (clock) otherClocks[name] = clock;
  }
  return renamed;
}
