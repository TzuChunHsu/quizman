/** Client-side view of the API contracts (mirrors packages/shared/src/contracts; the server is the source of truth). */
export type AnswerMode = 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
export type Difficulty = 'EASY' | 'NORMAL' | 'HARD';

export interface ApiEnvelope<T> {
  data: T | null;
  error: { code: string; message: string; details: unknown } | null;
  request_id: string;
  server_time: string;
}

export interface PublicQuestion {
  questionId: string;
  variantId: string;
  questionIndex: number;
  answerMode: AnswerMode;
  promptType: 'TEXT' | 'IMAGE' | 'IMAGE_TEXT';
  promptText?: string;
  instructionKey?: string;
  media?: { url: string; width: number; height: number; alt: string };
  options?: { id: string; text: string }[];
  categoryLabel?: string;
  lengthHint?: { kind: 'range' | 'exact'; min?: number; max?: number };
  opensAt: string | number;
  deadlineAt: string | number;
  limitMs: number;
}

export interface RunDto {
  runId: string;
  mode: 'CLASSIC' | 'TOPIC';
  answerMode: AnswerMode;
  state: 'NEXT_READY' | 'QUESTION_OPEN' | 'REVIVE_OFFER' | 'FINISHED' | 'CANCELLED';
  revision: number;
  questionIndex: number;
  score: number;
  correct: number;
  finishReason: string | null;
  classic: null | {
    level: number;
    indexInLevel: number;
    questionsPerLevel: number;
    lives: number;
    lifeCap: number;
    streak: number;
    levelsCleared: number;
    revivesUsed: number;
  };
  topic: null | { answered: number; correct: number; questionCount: number; stars: number | null };
  revive: null | {
    price: number | null;
    currency: 'gems';
    deadlineAt: string | null;
    restoresLives: number;
    remaining: number;
  };
}

export interface Reveal {
  correctOptionId: string | null;
  officialAnswer: string | null;
  explanation: string;
  source: { text: string; url: string | null };
}

export interface Credits {
  free: number;
  reserve: number;
  freeCap: number;
  reserveCap: number;
  nextCreditAt: string | null;
  nextEntryAt: string | null;
  fullAt: string | null;
  serverNow: string;
  exchangeOffers?: { id: string; currency: 'coins' | 'gems'; price: number; credits: number; perDay: number }[];
}

export interface Me {
  userId: string;
  isGuest: boolean;
  nickname: string;
  nicknameFreeChange: boolean;
  publicAlias: string;
  xp: { total: number; level: number; intoLevel: number; toNext: number | null };
  settings: Record<string, unknown>;
  wallet: null | { coins: number; gems: number; coinsDebt: number; gemsDebt: number };
  credits: Credits | null;
  ratings: {
    answerMode: AnswerMode;
    rating: number;
    tier: string;
    wins: number;
    losses: number;
    draws: number;
    games: number;
  }[];
}

export interface ServerEnvelope<T = unknown> {
  v: 1;
  type: string;
  matchId: string;
  seq: number;
  requestId?: string;
  serverTime: number;
  payload: T;
}
