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
  /** the question's subject (life, sports …), and for typed questions what kind of answer it wants */
  category?: string;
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
  topicId: string | null;
  difficulty: Difficulty | null;
  /** REVEAL = the last question has been judged (answer or timeout); /next opens the following one. */
  state: 'NEXT_READY' | 'QUESTION_OPEN' | 'REVEAL' | 'REVIVE_OFFER' | 'FINISHED' | 'CANCELLED';
  revision: number;
  questionIndex: number;
  score: number;
  correct: number;
  finishReason: string | null;
  classic: null | {
    format?: 'TEN' | 'SURVIVAL';
    level: number;
    indexInLevel: number;
    questionsPerLevel: number;
    checkpointEveryLevels?: number;
    lives: number;
    lifeCap: number;
    streak: number;
    levelsCleared: number;
    revivesUsed: number;
    levelProgressCorrect?: number;
    /** points of the current level so far */
    levelPoints?: number;
    /** what the last answer earned; total 0 after a miss */
    lastPoints?: { total: number; base: number; multiplierTenths: number; speed: number } | null;
  };
  topic: null | {
    answered: number;
    correct: number;
    questionCount: number;
    stars: number | null;
    streak?: number;
    starThresholdsPct?: [number, number, number];
  };
  revive: null | {
    price: number | null;
    currency: 'gems';
    deadlineAt: string | null;
    restoresLives: number;
    remaining: number;
    /** paid revive keeps the streak (2026Q4) */
    keepsStreak?: boolean;
    /** rewarded-ad revive: first death only, streak resets; null when not offered */
    ad?: { restoresLives: number; keepsStreak: boolean } | null;
    /** any revive makes the run personal-only (never on the PURE classic board) */
    countsForPublicBoard?: boolean;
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
  exchangeOffers?: {
    id: string;
    currency: 'coins' | 'gems';
    price: number;
    credits: number;
    perDay: number;
    leftToday?: number;
  }[];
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
  /** today's deterministic milestone rewards (Taipei day) and the shared daily caps */
  milestones: null | {
    today: { count: number; stickers: number };
    caps: { count: number; stickers: number };
  };
  legendSeason?: string;
  rankedSeason?: { name: string; endsAt: string } | null;
  ratings: {
    answerMode: AnswerMode;
    rating: number;
    tier: string;
    division?: 1 | 2 | 3 | null;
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
