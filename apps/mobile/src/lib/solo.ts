/** Solo flow helpers: quote → confirm → create (idempotent) — the cost and rewards are shown BEFORE charging. */
import { api, newKey } from './api';
import type { AnswerMode, Difficulty, RunDto } from './types';

export interface TenPayRules {
  perCorrect: number;
  perFast: number;
  accuracy: { pct: number; coins: number }[];
}

export interface EntryQuote {
  rules?: {
    classic?: {
      perCorrect: number;
      ten?: TenPayRules;
      levelXp: number;
      questions: number;
      combo: number;
      fastPct: number;
      xpCap: number;
      stages?: { from: number; coins: number; xp: number }[];
      bonus?: number[];
      duplicate?: number[];
    };
    checkpoint?: {
      everyLevels: number;
      base?: number;
      bonuses?: number[];
      dailyChests?: number;
      dailyCoins?: number;
      dailyPercent?: number[];
      tiers?: { from: number; name: string; base: number; rates: number[] }[];
    } | null;
  };
  quoteId: string;
  cost: number;
  payment: { fromFree: number; fromReserve: number };
  balance: { free: number; reserve: number };
  expiresAt: string;
}

export function entryQuote(body: {
  mode: 'CLASSIC' | 'TOPIC';
  answerMode: AnswerMode;
  topicId?: string;
  difficulty?: Difficulty;
}) {
  return api<EntryQuote>('/v1/solo/entry-quotes', { method: 'POST', body });
}

export function createRun(quoteId: string, key = newKey(), format?: 'TEN' | 'SURVIVAL') {
  return api<{ run: RunDto }>('/v1/solo/runs', { method: 'POST', body: { quoteId, format }, idempotencyKey: key });
}
