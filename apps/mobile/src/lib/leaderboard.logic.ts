/**
 * The ranked leaderboard. Everybody gets the same answer from the server: the first 100 and how many players stand on
 * each rating (`ladder`). The phone finds its own player's place in it, so the server never counts for one player.
 */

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

/** Players standing on each rating, highest first. */
export type Ladder = readonly (readonly [rating: number, players: number])[];

export interface Standing {
  rank: number;
  rating: number;
}

/**
 * Where a player stands. Equal ratings share a place, except on the list itself, where the row with their name tells it.
 * Null before the first ranked game of the season.
 */
export function ownStanding(
  mine: { rating: number; games: number } | undefined,
  name: string,
  board: { entries: readonly { rank: number; name: string; rating?: number }[]; ladder?: Ladder | null } | undefined,
): Standing | null {
  if (!mine || mine.games < 1 || !board?.ladder) return null;
  const { rating } = mine;
  const row = board.entries.find((e) => e.rating === rating && e.name === name);
  return { rank: row?.rank ?? playersAbove(board.ladder, rating) + 1, rating };
}

const playersAbove = (ladder: Ladder, rating: number) => ladder.reduce((n, [r, k]) => (r > rating ? n + k : n), 0);
export const playersOn = (ladder: Ladder) => ladder.reduce((n, [, k]) => n + k, 0);

/** What the player is after, for the bar at the foot of the board: the points to the next place above. */
export function chaseText({ rank, rating }: Standing, ladder: Ladder): string {
  const above = ladder.filter(([r]) => r > rating);
  const shared = playersAbove(ladder, rating) + 1;
  // somebody with the same rating stands above them on the list
  if (rank > shared) return `和第 ${shared.toLocaleString('zh-TW')} 名同分，再贏就超車`;
  const next = above.at(-1);
  if (!next) return '榜首是你，守住這一席';
  const place = playersAbove(ladder, next[0]) + 1;
  return `再 ${(next[0] - rating).toLocaleString('zh-TW')} 分追上第 ${place.toLocaleString('zh-TW')} 名`;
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
