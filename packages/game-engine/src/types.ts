export const ANSWER_MODES = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const;
export type AnswerMode = (typeof ANSWER_MODES)[number];

export const PROMPT_TYPES = ['TEXT', 'IMAGE', 'IMAGE_TEXT'] as const;
export type PromptType = (typeof PROMPT_TYPES)[number];

export const DIFFICULTIES = ['EASY', 'NORMAL', 'HARD'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const GAME_MODES = ['CLASSIC', 'TOPIC', 'ROOM', 'RANKED', 'TUTORIAL', 'DAILY'] as const;
export type GameMode = (typeof GAME_MODES)[number];

/** Stable resource IDs (plan §04.3). Display names live in config/i18n only. */
export const CURRENCIES = ['coins', 'gems'] as const;
export type Currency = (typeof CURRENCIES)[number];
export type ResourceId = Currency | 'play_credit';

/** Result kind of a single answered question. */
export type AnswerKind = 'OPTION' | 'TEXT' | 'PASS' | 'TIMEOUT';

export interface JudgedAnswer {
  correct: boolean;
  kind: AnswerKind;
  /** server-measured elapsed ms since question opensAt (undefined for timeouts) */
  elapsedMs?: number;
  /** question time limit in ms */
  limitMs: number;
}

/** Legacy 1–5 difficulty migration (plan §02.2). */
export function migrateLegacyDifficulty(level: 1 | 2 | 3 | 4 | 5): Difficulty {
  if (level <= 2) return 'EASY';
  if (level === 3) return 'NORMAL';
  return 'HARD';
}
