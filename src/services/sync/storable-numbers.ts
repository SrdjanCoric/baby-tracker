/**
 * Size limits of the server's fixed-precision number columns, as declared in the
 * database (`numeric(precision, scale)`). A value outside these limits makes the
 * server reject the whole write with "numeric field overflow".
 */
const NUMBER_COLUMN_LIMITS: Record<string, Record<string, { precision: number; scale: number }>> = {
  feedings: { amount_ml: { precision: 6, scale: 2 } },
  pumping_sessions: { amount_ml: { precision: 6, scale: 2 } },
  growth_measurements: {
    weight_kg: { precision: 5, scale: 3 },
    height_cm: { precision: 5, scale: 2 },
    head_cm: { precision: 5, scale: 2 },
  },
};

function fitsColumn(value: number, precision: number, scale: number): boolean {
  if (!Number.isFinite(value)) return false;
  const factor = 10 ** scale;
  return Math.round(Math.abs(value) * factor) < 10 ** precision;
}

/**
 * Replace numbers the server column cannot hold with null, so one impossible value
 * cannot block the upload of the rest of the entry. Returns the same record when
 * nothing had to change.
 */
export function clearUnstorableNumbers(
  table: string,
  record: Record<string, unknown>
): { record: Record<string, unknown>; cleared: string[] } {
  const limits = NUMBER_COLUMN_LIMITS[table];
  if (!limits) return { record, cleared: [] };

  const cleared = Object.entries(limits)
    .filter(([column, { precision, scale }]) => {
      const value = record[column];
      return typeof value === "number" && !fitsColumn(value, precision, scale);
    })
    .map(([column]) => column);

  if (cleared.length === 0) return { record, cleared };

  const sanitized = { ...record };
  for (const column of cleared) sanitized[column] = null;
  return { record: sanitized, cleared };
}
