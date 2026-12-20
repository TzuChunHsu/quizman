/** Presentation only. The server owns deadlines, scores and streaks. */
export function stageTime(remaining: number, duration: number) {
  const limit = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const ms = Number.isFinite(remaining) ? Math.min(limit, Math.max(0, remaining)) : 0;
  return {
    fraction: limit ? ms / limit : 0,
    seconds: Math.ceil(ms / 1000),
    max: Math.ceil(limit / 1000),
    urgent: ms <= 5000,
  };
}

/** What the question screen itself needs from the clock: the whole second shown and whether time is up. */
export function stageBeat(remaining: number, duration: number): { seconds: number; expired: boolean } {
  return { seconds: stageTime(remaining, duration).seconds, expired: !(remaining > 0) };
}

/** True when two beats would render the same, so the 100 ms timer can skip a re-render of the whole question. */
export function sameBeat(a: { seconds: number; expired: boolean }, b: { seconds: number; expired: boolean }) {
  return a.seconds === b.seconds && a.expired === b.expired;
}

// One cue per descending second. Clock corrections and delayed renders must not replay missed beats.
export function countdownCue(previous: number, current: number, locked: boolean) {
  if (locked || current >= previous || current > 3 || current < 0) return null;
  return current === 0 ? 'timeout' : 'countdown_tick';
}

// Only result numbers go into the card. Never include room codes, names, IDs or question content.
export type CardResult =
  | { mode: 'classic'; score: number; levels: number; revives: number }
  | { mode: 'topic'; score?: number; correct: number; total: number; stars: number }
  | { mode: 'ranked' | 'friends'; score: number; rank: number; players: number; tied: boolean };

export function cardCopy(result: CardResult) {
  switch (result.mode) {
    case 'classic':
      return {
        title: '經典闖關',
        value: String(result.score),
        unit: '分',
        detail: `通過 ${result.levels} 關　·　${result.revives ? '使用復活' : '全程零復活'}`,
      };
    case 'topic':
      return {
        title: '主題挑戰',
        value: `${result.correct} / ${result.total}`,
        unit: '題答對',
        detail: `${result.score === undefined ? '' : result.score + ' 分 · '}獲得 ${result.stars} 顆星`,
      };
    default:
      return {
        title: result.mode === 'ranked' ? '排位對戰' : '好友對戰',
        value: String(result.score),
        unit: '分',
        detail: `${result.players} 人對戰　·　${result.tied ? '和局' : '第 ' + result.rank + ' 名'}`,
      };
  }
}
