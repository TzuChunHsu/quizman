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

/** 100 entries are shown; whoever is below them aims for the last one */
const BOARD_SIZE = 100;
/** a goal further away than this is no goal, so the share of players is said instead */
const REACH = 200;

/** What the player is after, for the bar at the foot of the board: the points to the place above, or how they stand. */
export function chaseText(own: MyRankEntry, entries: readonly { rank: number; rating?: number }[]): string {
  if (own.rank === 1 && !own.rankFloor) return '榜首是你，守住這一席';
  const listed = own.rank <= BOARD_SIZE && !own.rankFloor;
  const goal = entries.find((e) => e.rank === (listed ? own.rank - 1 : BOARD_SIZE));
  if (goal?.rating !== undefined && own.rating !== undefined) {
    const gap = goal.rating - own.rating;
    // the board is up to half a minute older than the own place, so the one above may already be passed
    if (listed && gap > 0) return `再 ${gap.toLocaleString('zh-TW')} 分追上第 ${goal.rank} 名`;
    if (listed && gap === 0) return `和第 ${goal.rank} 名同分，再贏就超車`;
    if (!listed && gap >= 0 && gap <= REACH) return `再 ${(gap + 1).toLocaleString('zh-TW')} 分進前 ${BOARD_SIZE} 名`;
  }
  return own.topPct ? `約前 ${own.topPct}%` : '再打幾場，往上衝';
}

export interface TopStripSize {
  height: number;
  /** larger than the strip, so the face breaks out of it */
  face: number;
  name: number;
  rating: number;
  badge: number;
}

export const smallBoard = (width: number, height: number) => width < 380 || height < 700;

/** The first three places, from large to small. A small phone keeps the start of the list below them in sight. */
export function topStrips(width: number, height: number): TopStripSize[] {
  return smallBoard(width, height)
    ? [
        { height: 100, face: 114, name: 24, rating: 34, badge: 30 },
        { height: 82, face: 90, name: 21, rating: 27, badge: 25 },
        { height: 76, face: 83, name: 20, rating: 23, badge: 24 },
      ]
    : [
        { height: 126, face: 142, name: 29, rating: 43, badge: 40 },
        { height: 98, face: 108, name: 24, rating: 33, badge: 31 },
        { height: 90, face: 97, name: 22, rating: 30, badge: 29 },
      ];
}

/** The line of the points under a name. */
export const ratingLine = (size: number) => Math.ceil(size * 1.14);

/**
 * The size at which a long name on one of the first three plates takes two lines: with the title and the points under
 * it, it has to stay between the plate's own lines with a little air.
 */
export function topNameLeast(size: TopStripSize, title: number): number {
  return Math.min(19, Math.floor(Math.floor((size.height - 10 - title - ratingLine(size.rating)) / 2) / 1.22));
}
