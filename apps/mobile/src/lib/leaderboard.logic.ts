/**
 * Own place on a leaderboard (NEW-UI-10 個人名次); the server applies the board's own filters and tie order.
 * 2026Q4: the public topic board is gone (topic progress stays on the topic page); the classic board is PURE-only
 * (runs with no revive of any kind); ranked has separate 選擇題 and 打字 boards.
 */
export type BoardKind = 'ranked' | 'classic';
type Mode = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';

const TIER: Record<string, string> = {
  BRONZE: '銅',
  SILVER: '銀',
  GOLD: '金',
  PLATINUM: '白金',
  DIAMOND: '鑽石',
  MASTER: '大師',
  GRANDMASTER: '宗師',
  LEGEND: '傳奇',
};

export function rankTierLabel(tier?: string | null) {
  return tier && Object.hasOwn(TIER, tier) ? TIER[tier] : null;
}

export function earnedRankings<T extends { tier: string; games: number }>(
  ratings: T[] | undefined,
  guest: boolean,
): T[] {
  return guest ? [] : (ratings ?? []).filter((r) => r.games > 0 && rankTierLabel(r.tier) !== null);
}

export interface MyRankEntry {
  topPct?: number;
  rank: number;
  /** The given place is only a lower bound when no recent snapshot exists. */
  rankFloor?: boolean;
  rating?: number;
  games?: number;
  score?: number;
  levels?: number;
  correct?: number;
  stars?: number;
  /** when the place was true (ISO 8601); places below 1,000 come from a snapshot at most 5 minutes old */
  rankAsOf?: string;
  rankRealtime?: boolean;
}

/** GET path for the caller's rank on a board. */
export function myRankPath(kind: BoardKind, mode: Mode): string {
  return `/v1/me/leaderboard-rank?board=${kind}&answerMode=${mode}${kind === 'ranked' ? '&precision=bounded' : ''}`;
}

/** The line under the classic board that says what counts. */
export const PURE_NOTE = '經典榜只收沒有復活過的紀錄（PURE）。用過汪鑽或廣告復活的局，只算進你的個人紀錄。';

/** The numeral on a row; a floor says "more than", never an exact place. */
export const placeLabel = (rank: number, floor = false) =>
  floor ? `${(rank - 1).toLocaleString('zh-TW')}+` : rank.toLocaleString('zh-TW');

/** "名次更新於 14:05" for a place taken from a snapshot (below the top 1,000), null for a live place. */
export function myRankUpdatedText(entry: MyRankEntry | null | undefined): string | null {
  if (!entry || entry.rankRealtime !== false || !entry.rankAsOf) return null;
  const at = new Date(entry.rankAsOf);
  if (Number.isNaN(at.getTime())) return null;
  const hh = String(at.getHours()).padStart(2, '0');
  const mm = String(at.getMinutes()).padStart(2, '0');
  return `名次更新於 ${hh}:${mm}（前 1,000 名即時更新，其他每 5 分鐘更新）`;
}
