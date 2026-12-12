/** Unified error codes (plan §09, §09.2, §04.2). */
export const ERROR_CODES = [
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'INVALID_STATE',
  'EXPIRED',
  'RATE_LIMITED',
  'CONFLICT',
  'INSUFFICIENT_FUNDS',
  'INSUFFICIENT_PLAY_CREDIT',
  'POOL_UNAVAILABLE',
  'QUOTE_EXPIRED',
  'PRICE_CHANGED',
  'ACTIVE_RUN_EXISTS',
  'DAILY_LIMIT',
  'RESERVE_CAP',
  'MODE_DISABLED',
  'MAINTENANCE',
  'CLIENT_TOO_OLD',
  'REFUND_ALREADY_APPLIED',
  'IDEMPOTENCY_CONFLICT',
  'ANSWER_MODE_MISMATCH',
  'INVALID_ANSWER_PAYLOAD',
  'MEDIA_UNAVAILABLE',
  'ALREADY_OWNED',
  'GUEST_NOT_ALLOWED',
  'QUEUE_CLOSED',
  'ROOM_FULL',
  'ROOM_NOT_FOUND',
  'BANNED',
  'SIGNATURE_INVALID',
  'INTERNAL',
  'TEMPORARY_UNAVAILABLE',
  /** 2026Q4: a feature whose migration, provider or store setup is not in place yet */
  'FEATURE_UNAVAILABLE',
  /** 2026Q4: the topic public leaderboard was removed; old clients get this instead of a page */
  'BOARD_REMOVED',
  /** 2026Q4: a rewarded-ad placement is still cooling down */
  'COOLDOWN',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_FAILED: 400,
  INVALID_STATE: 409,
  EXPIRED: 410,
  RATE_LIMITED: 429,
  CONFLICT: 409,
  INSUFFICIENT_FUNDS: 402,
  INSUFFICIENT_PLAY_CREDIT: 402,
  POOL_UNAVAILABLE: 409,
  QUOTE_EXPIRED: 410,
  PRICE_CHANGED: 409,
  ACTIVE_RUN_EXISTS: 409,
  DAILY_LIMIT: 429,
  RESERVE_CAP: 409,
  MODE_DISABLED: 403,
  MAINTENANCE: 503,
  CLIENT_TOO_OLD: 426,
  REFUND_ALREADY_APPLIED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  ANSWER_MODE_MISMATCH: 400,
  INVALID_ANSWER_PAYLOAD: 400,
  MEDIA_UNAVAILABLE: 503,
  ALREADY_OWNED: 409,
  GUEST_NOT_ALLOWED: 403,
  QUEUE_CLOSED: 403,
  ROOM_FULL: 409,
  ROOM_NOT_FOUND: 404,
  BANNED: 403,
  SIGNATURE_INVALID: 401,
  INTERNAL: 500,
  TEMPORARY_UNAVAILABLE: 503,
  FEATURE_UNAVAILABLE: 503,
  BOARD_REMOVED: 410,
  COOLDOWN: 429,
};

export class ApiError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
  }
  get status() {
    return ERROR_STATUS[this.code];
  }
}
