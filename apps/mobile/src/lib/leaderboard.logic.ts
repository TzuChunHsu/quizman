/** Own place on a leaderboard (NEW-UI-10 個人名次); the server applies the board's own filters and tie order. */
export type BoardKind = 'ranked' | 'classic' | 'topic';
type Mode = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';

export interface MyRankEntry {
  rank: number;
  rating?: number;
  games?: number;
  score?: number;
  levels?: number;
  correct?: number;
  stars?: number;
}

/** GET path for the caller's rank, or null while a topic board has no topic picked. */
export function myRankPath(kind: BoardKind, mode: Mode, topicId: string | null, difficulty: string): string | null {
  if (kind !== 'topic') return `/v1/me/leaderboard-rank?board=${kind}&answerMode=${mode}`;
  if (!topicId) return null;
  return `/v1/me/leaderboard-rank?board=topic&answerMode=${mode}&topicId=${topicId}&difficulty=${difficulty}`;
}

/** "你的名次：第 12 名・1050 分" or "你還沒有上榜". */
export function myRankText(kind: BoardKind, entry: MyRankEntry | null | undefined): string {
  if (!entry) return kind === 'ranked' ? '你本季還沒有上榜' : '你還沒有上榜';
  const value =
    kind === 'ranked'
      ? `${entry.rating} 分`
      : kind === 'classic'
        ? `${entry.score} 分・${entry.levels} 關`
        : `答對 ${entry.correct} 題`;
  return `你的名次：第 ${entry.rank} 名・${value}`;
}
