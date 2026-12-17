// Operator dashboards projection (V8 §4, docs/DASHBOARDS.md). Pure helpers so they can be tested without Directus.
// The API reads every figure from the game database and sends aggregates only: one row per figure (players, gameplay,
// economy, health) with an honest status, and one row per Taipei day, currency and ledger source for the economy
// charts. Nothing here invents a value: a figure the API has no data for stays empty and says why.

export const KPI_COLLECTION = 'ana_kpi';
export const ECONOMY_COLLECTION = 'ana_economy_daily';

export const STATUS_TEXT = { EXACT: '精確', LOWER_BOUND: '估計（下限）', NO_DATA: '無資料' };
export const BOARD_TEXT = {
  players: '玩家與留存',
  gameplay: '玩法與內容',
  economy: '經濟與營運活動',
  health: '系統健康',
};
const CURRENCY_TEXT = { coins: '金幣', gems: '汪鑽', credits: '靈感' };

const known = (map, key, what) => {
  if (!Object.prototype.hasOwnProperty.call(map, key)) throw new Error(`dashboards: unknown ${what} ${key}`);
  return map[key];
};

function display(value, unit) {
  if (value === null || value === undefined) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('dashboards: value is not a number');
  const text = Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(1);
  return unit ? (unit === '%' ? `${text}%` : `${text} ${unit}`) : text;
}

/** API kpis → projection rows. An unknown board or status is refused rather than shown under a wrong label. */
export function kpiRows(data, syncedAt) {
  return (data?.kpis ?? []).map((k) => ({
    id: k.id,
    board: k.board,
    board_label: known(BOARD_TEXT, k.board, 'board'),
    sort: k.sort,
    label: k.label,
    value: k.value ?? null,
    unit: k.unit ?? '',
    display: display(k.value, k.unit),
    status: known(STATUS_TEXT, k.status, 'status'),
    note: k.note ?? '',
    synced_at: syncedAt,
  }));
}

/** API economy days → projection rows with the net change, for time series grouped by day. */
export function economyRows(data, syncedAt) {
  return (data?.economy ?? []).map((r) => ({
    id: `${r.day}|${r.currency}|${r.sourceType}`,
    day: r.day,
    currency: r.currency,
    currency_label: known(CURRENCY_TEXT, r.currency, 'currency'),
    source_type: r.sourceType,
    source_label: r.sourceLabel || r.sourceType,
    credited: r.credited,
    debited: r.debited,
    net: r.credited - r.debited,
    entries: r.entries,
    synced_at: syncedAt,
  }));
}
