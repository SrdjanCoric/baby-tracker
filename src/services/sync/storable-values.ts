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

/**
 * Length limits of the server's free-text columns (`varchar(n)`). A longer value
 * makes the server reject the whole write with "value too long". Columns that hold
 * one of a fixed set of values (side, type) are left out: shortening those would
 * store a wrong value instead of a shorter one.
 */
const TEXT_COLUMN_LIMITS: Record<string, Record<string, number>> = {
  feedings: { food_type: 100 },
  babies: { name: 100 },
};

function fitsNumberColumn(value: number, precision: number, scale: number): boolean {
  if (!Number.isFinite(value)) return false;
  const factor = 10 ** scale;
  return Math.round(Math.abs(value) * factor) < 10 ** precision;
}

// Postgres counts characters (code points); JS string length counts UTF-16 units.
function characters(value: string): string[] {
  return Array.from(value);
}

/**
 * Make a record fit the server's column limits so one impossible value cannot block
 * the upload of the rest of the entry: numbers too large are sent blank, free text
 * too long is shortened to the limit. Returns the same record when nothing changed.
 */
export function fitStorableValues(
  table: string,
  record: Record<string, unknown>
): { record: Record<string, unknown>; cleared: string[]; trimmed: string[] } {
  const numberLimits = NUMBER_COLUMN_LIMITS[table] ?? {};
  const textLimits = TEXT_COLUMN_LIMITS[table] ?? {};

  const cleared = Object.entries(numberLimits)
    .filter(([column, { precision, scale }]) => {
      const value = record[column];
      return typeof value === "number" && !fitsNumberColumn(value, precision, scale);
    })
    .map(([column]) => column);

  const trimmed = Object.entries(textLimits)
    .filter(([column, limit]) => {
      const value = record[column];
      return typeof value === "string" && characters(value).length > limit;
    })
    .map(([column]) => column);

  if (cleared.length === 0 && trimmed.length === 0) {
    return { record, cleared, trimmed };
  }

  const fitted = { ...record };
  for (const column of cleared) fitted[column] = null;
  for (const column of trimmed) {
    fitted[column] = characters(fitted[column] as string)
      .slice(0, textLimits[column])
      .join("");
  }
  return { record: fitted, cleared, trimmed };
}
