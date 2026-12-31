/** Formatting for the play history and ranked summary (GET /v1/me/history, GET /v1/me/ranked). Pure; history.test.ts. */
import type { AnswerMode } from './types';

export interface RunRow {
  run_id: string;
  mode: 'CLASSIC' | 'TOPIC';
  answer_mode: AnswerMode;
  topic_id: string | null;
  difficulty: 'EASY' | 'NORMAL' | 'HARD' | null;
  state: string;
  end_reason: string | null;
  started_at: string;
  ended_at: string | null;
  score: number | null;
}
export interface MatchRow {
  match_id: string;
  kind: 'RANKED' | 'ROOM';
  answer_mode: AnswerMode;
  season_id: string | null;
  status: string;
  ended_at: string;
  /** points; legs won in 極限攻防 */
  total: number;
  correct: number;
  /** older servers leave these two out */
  question_count?: number;
  duel?: boolean;
  rank: number;
  outcome: 'WIN' | 'LOSS' | 'DRAW' | null;
  abandoned: boolean;
  coins_awarded: number;
  rival?: boolean;
  rating_delta: number | null;
  rating_after: number | null;
  players: number;
}
export interface SurvivalHistoryRow {
  kind: 'CATEGORY_SURVIVAL';
  match_id: string;
  ended_at: string;
  rank: number;
  correct: number;
  players: number;
  abandoned: boolean;
  outcome: 'WIN' | null;
}

export interface HistoryPage {
  runs: RunRow[];
  matches: (MatchRow | SurvivalHistoryRow)[];
  nextRunsCursor: string | null;
  nextMatchesCursor: string | null;
}
export interface RankedSeasonView {
  seasonId: string;
  seasonName: string;
  endsAt?: string;
  current: boolean;
  answerMode: AnswerMode;
  rating: number;
  peakRating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRatePct: number | null;
  currentWinStreak: number;
  /** V7 §15, present only when flags.rankedProgress is on */
  progress?: import('./experience').RankedProgress | null;
  bestWinStreak: number;
}

const DIFF = { EASY: '簡單', NORMAL: '普通', HARD: '困難' } as const;
const OUTCOME = { WIN: '勝', LOSS: '敗', DRAW: '和' } as const;

/** Local date and time in Taipei, e.g. "12/11 20:05". The game's day boundaries are Taipei time. */
export function whenText(iso: string | null): string {
  if (!iso) return '進行中';
  const d = new Date(Date.parse(iso) + 8 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export function runTitle(r: RunRow, labels: Record<AnswerMode, string>, topicName?: string): string {
  const mode = r.mode === 'CLASSIC' ? '經典闖關' : `主題${topicName ? `「${topicName}」` : ''}`;
  const diff = r.difficulty ? `・${DIFF[r.difficulty]}` : '';
  return `${mode}${diff}・${labels[r.answer_mode]}`;
}

export function runResult(r: RunRow): string {
  if (r.state === 'CANCELLED') return '已取消';
  if (r.state !== 'FINISHED') return '未完成';
  return r.score === null ? '已完成' : `${r.score.toLocaleString('zh-TW')} 分`;
}

export function matchTitle(m: MatchRow | SurvivalHistoryRow, labels: Record<AnswerMode, string>): string {
  if (m.kind === 'CATEGORY_SURVIVAL') return `逛三園・${m.players} 人`;
  return `${m.kind === 'RANKED' ? '排位賽' : '好友房'}・${m.duel ? '極限攻防' : labels[m.answer_mode]}${m.kind === 'RANKED' ? '' : `・${m.players} 人`}`;
}

export function matchResult(m: MatchRow | SurvivalHistoryRow): string {
  if (m.kind === 'CATEGORY_SURVIVAL') {
    const result = m.abandoned ? '中途離開' : m.outcome === 'WIN' ? '獲勝' : `第 ${m.rank} 名`;
    return `${result}・答對 ${m.correct} 題`;
  }
  const parts: string[] = [];
  if (m.abandoned) parts.push('中途離開');
  else if (m.outcome) parts.push(OUTCOME[m.outcome]);
  else parts.push(`第 ${m.rank} 名`);
  if (m.duel) parts.push(`贏 ${m.total} 局`);
  else parts.push(m.question_count ? `答對 ${m.correct}/${m.question_count}` : `答對 ${m.correct} 題`);
  if (m.rating_delta !== null) parts.push(`積分 ${m.rating_delta >= 0 ? '+' : ''}${m.rating_delta}`);
  return parts.join('・');
}

export function rankedLine(s: RankedSeasonView): string {
  const rate = s.winRatePct === null ? '尚無勝負' : `勝率 ${s.winRatePct}%`;
  return `${s.wins} 勝 ${s.losses} 敗 ${s.draws} 和・${rate}・最高連勝 ${s.bestWinStreak}`;
}

/** Current season first, then by answer mode, then newest season name. */
export function orderSeasons(seasons: RankedSeasonView[]): RankedSeasonView[] {
  return [...seasons].sort(
    (a, b) =>
      Number(b.current) - Number(a.current) ||
      b.seasonName.localeCompare(a.seasonName) ||
      a.answerMode.localeCompare(b.answerMode),
  );
}
