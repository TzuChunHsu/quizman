// Active players projection (takeover spec §7, API migration 0051). Pure helpers so they can be tested without Directus.
// The API sends aggregates only: one row per Taipei day with DAU, WAU and MAU and whether each is exact. A figure whose
// window starts before tracking began is a lower bound, and the dashboard must never show it as exact.

export const ACTIVITY_COLLECTION = 'ana_activity';
export const LATEST_ID = 'LATEST';
export const EXACT = '精確';
export const ESTIMATED = '估計（下限）';

const status = (exact) => (exact === true ? EXACT : ESTIMATED);

/** API rows (newest first) → projection rows, plus a LATEST copy of the newest day for the metric panels. */
export function activityRows(data, syncedAt) {
  const rows = (data?.rows ?? []).map((r) => ({
    id: r.day,
    day: r.day,
    dau: r.dau,
    dau_guests: r.dauGuests,
    dau_registered: r.dau - r.dauGuests,
    wau: r.wau,
    mau: r.mau,
    mau_guests: r.mauGuests,
    mau_registered: r.mau - r.mauGuests,
    dau_status: status(r.dauExact),
    wau_status: status(r.wauExact),
    mau_status: status(r.mauExact),
    tracked_from: r.trackedFrom,
    synced_at: syncedAt,
  }));
  const newest = rows.reduce((a, b) => (!a || b.day > a.day ? b : a), null);
  return newest ? [...rows, { ...newest, id: LATEST_ID }] : rows;
}
