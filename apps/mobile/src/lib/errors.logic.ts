/**
 * Player-facing text for API error codes (plan §09 codes). Server messages are developer English and are never shown
 * to players; an unknown code gets a generic sentence with the code so support can still trace it.
 */
export const API_ERROR_TEXT: Readonly<Record<string, string>> = {
  INSUFFICIENT_FUNDS: '餘額不足。',
  POOL_UNAVAILABLE: '題庫暫時不足，這個難度先休息一下。',
  ACTIVE_RUN_EXISTS: '你還有一場未完成的挑戰。',
  QUEUE_CLOSED: '排位目前未開放，請看開放時段。',
  MODE_DISABLED: '此功能暫時關閉。',
  MAINTENANCE: '系統維護中。',
  CLIENT_TOO_OLD: '請更新 App 後再繼續。',
  GUEST_NOT_ALLOWED: '請先綁定帳號才能使用此功能。',
  DAILY_LIMIT: '今日次數已達上限。',
  PRICE_CHANGED: '商品或價格已更新，請重新確認。',
  QUOTE_EXPIRED: '報價已過期，請重新確認。',
  ALREADY_OWNED: '你已擁有此物品。',
  ROOM_NOT_FOUND: '找不到房間或已過期。',
  ROOM_FULL: '房間已滿。',
  BANNED: '帳號暫停使用中。',
  RATE_LIMITED: '操作太頻繁，請稍後。',
  NETWORK: '網路連線不穩，請稍後再試。',
  UNAUTHORIZED: '登入已過期，請重新登入。',
  FORBIDDEN: '沒有權限進行這個操作。',
  NOT_FOUND: '找不到資料。',
  VALIDATION_FAILED: '輸入內容不正確。',
  INVALID_STATE: '目前無法進行這個操作。',
  EXPIRED: '已過期，請重新操作。',
  CONFLICT: '資料已更新，請重新整理後再試。',
  IDEMPOTENCY_CONFLICT: '重複送出的內容不一致，請重新操作。',
  TEMPORARY_UNAVAILABLE: '服務暫時無法使用，請稍後再試。',
  INTERNAL: '系統發生錯誤，請稍後再試。',
  // 2026Q4
  FEATURE_UNAVAILABLE: '這個功能還沒開放。',
  BOARD_REMOVED: '主題公開榜已經下架，你的主題進度在各主題頁。',
  COOLDOWN: '還在冷卻中，等一下再來領。',
};

export function apiErrorText(code: string, details?: unknown): string {
  const reason = details && typeof details === 'object' ? (details as { reason?: unknown }).reason : undefined;
  if (code === 'CONFLICT' && reason === 'ACTIVITY_LOCKED') return '你已經在其他房間、排位佇列或對戰中，請先離開再試。';
  if (code === 'CONFLICT' && reason === 'PURCHASE_LIMIT') return '這個禮包你已經買過了，不會再收費。';
  if (code === 'CONFLICT' && reason === 'MATCH_ALREADY_PAIRED') return '已找到對手，正在進入對戰。';
  if (code === 'MODE_DISABLED' && reason === 'SUPPORT_MOVED') {
    const email = (details as { contactEmail?: unknown }).contactEmail;
    return typeof email === 'string'
      ? `客服改用電子郵件，請寄信到 ${email}。`
      : '客服改用電子郵件，請到設定頁查看信箱。';
  }
  if (code === 'VALIDATION_FAILED' && reason === 'NAME_BLOCKED_WORD') return '這個名字含有不適合的字，換一個試試。';
  if (code === 'VALIDATION_FAILED' && reason === 'NAME_RESERVED') return '這個名字容易被當成官方人員，換一個試試。';
  if (code === 'VALIDATION_FAILED' && reason === 'NAME_CONTACT') return '名字裡不能放網址、電話或通訊帳號。';
  if (code === 'FORBIDDEN' && reason === 'INVITE_EXPIRED')
    return '這個邀請連結已過期。房間還開著的話，可以請房主給你房號，用房號加入。';
  return API_ERROR_TEXT[code] ?? `操作無法完成，請稍後再試（${code}）。`;
}

/** The run a player can go back to when the server refuses a second one (`ACTIVE_RUN_EXISTS` carries its id). */
export function activeRunIdFrom(code: string, details?: unknown): string | null {
  if (code !== 'ACTIVE_RUN_EXISTS' || !details || typeof details !== 'object') return null;
  const id = (details as { runId?: unknown }).runId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * True when a paid request failed without a definite answer: the connection dropped, the server failed, or the same
 * Idempotency-Key is still being processed. The charge may or may not have happened, so the confirm sheet keeps its
 * quote and key; pressing confirm again replays the same key and the server returns the first result instead of
 * charging twice. A refusal with a code (INSUFFICIENT_FUNDS, PRICE_CHANGED, QUOTE_EXPIRED, ...) is definite.
 */
export function purchaseOutcomeUnknown(code: string, status: number, details?: unknown): boolean {
  if (code === 'NETWORK' || code === 'TEMPORARY_UNAVAILABLE' || code === 'INTERNAL') return true;
  if (code === 'CONFLICT') {
    const reason = details && typeof details === 'object' ? (details as { reason?: unknown }).reason : undefined;
    return reason === undefined;
  }
  return status >= 500;
}

/** Shown beside the kept confirm sheet after an unknown outcome. */
export const PURCHASE_OUTCOME_UNKNOWN_TEXT = '還不確定有沒有成功。再按一次確認會沿用同一筆交易，不會重複扣款。';
