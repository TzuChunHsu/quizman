export const ANSWER_MODES = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'] as const;
export type AnswerMode = (typeof ANSWER_MODES)[number];

export const DIFFICULTIES = ['EASY', 'NORMAL', 'HARD'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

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
