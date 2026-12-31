import type { ShareField } from './experience';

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
export function countdownCue(previous: number, current: number, locked: boolean, finale = false) {
  if (locked || current >= previous || current > 3 || current < 0) return null;
  return current === 0 ? 'timeout' : finale ? 'heartbeat' : 'countdown_tick';
}

// Only result numbers go into the card. Never include room codes, names, IDs or question content.
export type CardResult =
  | { mode: 'classic'; ten?: boolean; score: number; levels: number; revives: number }
  | { mode: 'topic'; score?: number; correct: number; total: number; stars: number }
  | { mode: 'ranked' | 'friends'; score: number; rank: number; players: number; tied: boolean };

export function cardCopy(result: CardResult) {
  switch (result.mode) {
    case 'classic':
      return {
        title: '經典闖關',
        value: String(result.score),
        unit: '分',
        // 經典十題 has no levels to boast about; its line comes from `extra` (答對 x / 10)
        detail: result.ten ? '' : `通過 ${result.levels} 關　·　${result.revives ? '使用復活' : '全程零復活'}`,
      };
    case 'topic':
      return {
        title: '主題挑戰',
        value: result.score === undefined ? `${result.correct} / ${result.total}` : String(result.score),
        unit: result.score === undefined ? '題答對' : '分',
        detail: `獲得 ${result.stars} 顆星`,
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

/** What the card adds to the score. Only the player's own name may stand on it, never somebody else's. */
export interface CardFacts {
  /** the way of playing, on the tag */
  tag: string;
  /** how it went, in one line */
  headline: string;
  /** the best moment, under it */
  moment?: string;
  /** every answer in order, when there are few enough to draw */
  marks?: boolean[];
  /** one against one: the other side's result, without a name */
  versus?: { score: string; marks?: boolean[] };
  stats: { label: string; value: string }[];
}

/** The longest run of right answers. */
export function bestRun(marks: readonly boolean[]): number {
  let best = 0;
  let now = 0;
  for (const m of marks) best = Math.max(best, (now = m ? now + 1 : 0));
  return best;
}

const MAX_MARKS = 30;
const percent = (right: number, total: number) => `${total > 0 ? Math.round((right * 100) / total) : 0}%`;

export function soloFacts(r: {
  tag: string;
  won: boolean;
  record?: boolean;
  right: number;
  total: number;
  marks?: readonly boolean[];
  levels?: number;
  stars?: number;
  coins?: number;
}): CardFacts {
  const whole = !!r.marks && r.marks.length === r.total;
  const run = whole ? bestRun(r.marks!) : 0;
  return {
    tag: r.tag,
    headline: r.record
      ? '個人新紀錄！'
      : r.total > 0 && r.right === r.total
        ? '全部答對！'
        : r.won
          ? '表現亮眼'
          : '下次會更好',
    ...(whole && r.total <= MAX_MARKS ? { marks: [...r.marks!] } : {}),
    stats: [
      { label: '答對', value: `${r.right} / ${r.total}` },
      { label: '正確率', value: percent(r.right, r.total) },
      ...(run > 1 ? [{ label: '最高連對', value: `${run} 題` }] : []),
      ...(r.levels ? [{ label: '通過關卡', value: `${r.levels} 關` }] : []),
      ...(r.stars === undefined ? [] : [{ label: '星星', value: `${r.stars} / 3` }]),
      ...(r.coins ? [{ label: '賺到', value: `${r.coins} 幣` }] : []),
    ].slice(0, 4),
  };
}

export function matchFacts(r: {
  tag: string;
  ranked: boolean;
  outcome: 'win' | 'lose' | 'draw' | null;
  rank: number;
  players: number;
  marks?: readonly boolean[];
  theirs?: { score: string; marks?: readonly boolean[] };
  /** the best moment of the match */
  moment?: string | null;
  rating?: { after: number; delta: number; tier: string } | null;
}): CardFacts {
  const marks = r.marks?.length && r.marks.length <= MAX_MARKS ? [...r.marks] : undefined;
  const right = marks?.filter(Boolean).length ?? 0;
  const run = marks ? bestRun(marks) : 0;
  const result =
    r.players > 2 ? `第 ${r.rank} 名` : r.outcome === 'win' ? '勝利！' : r.outcome === 'draw' ? '平手' : '惜敗';
  return {
    tag: r.tag,
    headline: result,
    ...(r.moment ? { moment: r.moment } : {}),
    ...(marks ? { marks } : {}),
    ...(r.theirs
      ? {
          versus: {
            score: r.theirs.score,
            ...(marks && r.theirs.marks?.length === marks.length ? { marks: [...r.theirs.marks] } : {}),
          },
        }
      : {}),
    stats: [
      ...(marks ? [{ label: '正確率', value: percent(right, marks.length) }] : []),
      ...(run > 1 ? [{ label: '最高連對', value: `${run} 題` }] : []),
      ...(r.rating
        ? [
            ...(r.rating.tier ? [{ label: '段位', value: r.rating.tier }] : []),
            { label: '積分', value: `${r.rating.after} ${r.rating.delta >= 0 ? '+' : ''}${r.rating.delta}` },
          ]
        : []),
      ...(r.players > 2 ? [{ label: '參賽', value: `${r.players} 人` }] : []),
    ].slice(0, 4),
  };
}

interface PlayerCardData {
  nickname: string;
  friendCode: string;
  level: number;
  rank?: string;
  title?: string;
  stats?: { correct: number; bestStreak: number | null };
  achievements?: number;
  collection?: { owned: number; total: number };
}

/** Build a share card from explicitly allowed public fields, never the profile DTO itself. */
export function playerCardCopy(fields: readonly ShareField[], p: PlayerCardData): ReturnType<typeof cardCopy> {
  const includes = (f: ShareField) => fields.includes(f);
  const summary = [includes('level') ? `Lv.${p.level}` : '', includes('rank') ? p.rank : '']
    .filter(Boolean)
    .join(' · ');
  const stats =
    includes('rank') && p.stats
      ? [
          `答對 ${p.stats.correct.toLocaleString('zh-TW')} 題`,
          p.stats.bestStreak === null ? '' : `最高連對 ${p.stats.bestStreak.toLocaleString('zh-TW')}`,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  const extras = [
    includes('achievements') && p.achievements !== undefined ? `已解鎖 ${p.achievements} 個成就` : '',
    includes('collection') && p.collection && p.collection.total > 0
      ? `收藏 ${p.collection.owned} / ${p.collection.total}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    title: includes('nickname') ? p.nickname : '玩家名片',
    value: p.friendCode,
    unit: '好友碼',
    detail: [includes('title') ? p.title : '', summary, stats, extras].filter(Boolean).join('\n'),
  };
}
