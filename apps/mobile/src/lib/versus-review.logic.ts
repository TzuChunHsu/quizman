/** The comparison lines of the 1v1 review. Pure; the numbers are MATCH_END's own standings. */
export interface ReviewStanding {
  userId: string;
  nickname: string;
  total: number;
  rank: number;
  abandoned?: boolean;
  correct?: number;
  bestStreak?: number;
  avgMs?: number | null;
  marks?: boolean[];
}

export interface ReviewRow {
  label: string;
  mine: string;
  theirs: string;
  better: 'mine' | 'theirs' | null;
}

export function reviewRows(mine: ReviewStanding, theirs: ReviewStanding): ReviewRow[] {
  const rows: ReviewRow[] = [];
  const add = (
    label: string,
    a: number | null | undefined,
    b: number | null | undefined,
    show: (n: number) => string,
    lowWins = false,
  ) => {
    if (a === undefined && b === undefined) return;
    const known = typeof a === 'number' && typeof b === 'number' && a !== b;
    rows.push({
      label,
      mine: typeof a === 'number' ? show(a) : '—',
      theirs: typeof b === 'number' ? show(b) : '—',
      better: known ? (a < b === lowWins ? 'mine' : 'theirs') : null,
    });
  };
  const count = mine.marks?.length ?? theirs.marks?.length;
  add('答對', mine.correct, theirs.correct, (n) => (count ? `${n}/${count}` : String(n)));
  add('最長連對', mine.bestStreak, theirs.bestStreak, String);
  add('平均作答', mine.avgMs, theirs.avgMs, (n) => `${(n / 1000).toFixed(1)} 秒`, true);
  return rows;
}

/** Who stands on top of the review: the winner; after a draw it is me. */
export const reviewOrder = (mine: ReviewStanding, theirs: ReviewStanding): ReviewStanding[] =>
  theirs.rank < mine.rank ? [theirs, mine] : [mine, theirs];
