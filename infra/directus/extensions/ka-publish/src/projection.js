// Writes the tables whose rows come from elsewhere and are never edited here: the ana_ and ops_iap_ figures, replaced
// whole from one answer of the API on every sync, and the rows of ka_config_fields. Written through Directus each row
// took two statements (is it there, then the update): 2,400 round trips for the topic and cosmetic figures alone, every
// 10 to 30 minutes, whether or not anything had changed. Here a batch is one statement.

const BATCH = 500;

// Directus stores lists and objects of these tables as JSON text too, the `flags` column included
const cell = (v) =>
  v === undefined ? null : v && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v;

/** Rows as the database takes them: one per key (the last one wins), lists and objects as text. */
export function plainRows(rows, key = 'id') {
  const byKey = new Map();
  for (const r of rows) byKey.set(r[key], Object.fromEntries(Object.entries(r).map(([k, v]) => [k, cell(v)])));
  return [...byKey.values()];
}

/** Inserts the rows or updates the ones already there. A column that only some rows of a batch have is cleared in the others. */
export async function upsertRows(database, table, rows, key = 'id') {
  const all = plainRows(rows, key);
  for (let i = 0; i < all.length; i += BATCH)
    await database(table)
      .insert(all.slice(i, i + BATCH))
      .onConflict(key)
      .merge();
}

/** Makes `table` exactly these rows, which all carry `syncedAt`. Readers see the old rows or the new ones, never a mix. */
export async function replaceProjection(database, table, rows, syncedAt) {
  await database.transaction(async (trx) => {
    await upsertRows(trx, table, rows);
    await trx(table).whereNot('synced_at', syncedAt).orWhereNull('synced_at').del();
  });
}
