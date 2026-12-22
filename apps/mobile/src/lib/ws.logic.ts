/** Pure WebSocket helpers: reconnect backoff with jitter, and in-order/duplicate-safe envelope handling. */

/** Exponential backoff 0.5s → 8s, full jitter in [50%, 100%]; jitter source injected for tests. */
export function backoffMs(attempt: number, jitter: () => number): number {
  const base = Math.min(8000, 500 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.5 + 0.5 * jitter()));
}

/** Tracks the last applied server seq: drops duplicates/out-of-date envelopes, reports gaps (→ RESUME). */
/**
 * Server replies outside the ordered stream (room: PONG, ERROR; matchmaker queue: QUEUE_STATUS, MATCH_FOUND). They
 * never consume a sequence number, so they bypass duplicate/gap detection. Mirrors UNORDERED_SERVER_TYPES in
 * services/realtime/src/room-core.ts.
 */
export const UNORDERED_TYPES: ReadonlySet<string> = new Set(['PONG', 'ERROR', 'QUEUE_STATUS', 'MATCH_FOUND']);

export class SeqTracker {
  lastSeq = 0;

  /** What to do with an inbound envelope. A SNAPSHOT is the full state at its seq, so it re-bases the stream. */
  classify(type: string, seq: number): 'apply' | 'duplicate' | 'gap' {
    if (UNORDERED_TYPES.has(type)) return 'apply';
    if (type === 'SNAPSHOT') {
      this.lastSeq = seq;
      return 'apply';
    }
    return this.accept(seq);
  }

  accept(seq: number): 'apply' | 'duplicate' | 'gap' {
    if (seq <= this.lastSeq) return 'duplicate';
    const gap = this.lastSeq > 0 && seq > this.lastSeq + 1;
    this.lastSeq = seq;
    return gap ? 'gap' : 'apply';
  }

  reset() {
    this.lastSeq = 0;
  }
}

/** Client request ids: 8–64 chars [A-Za-z0-9_-]. */
export function requestId(uuid: string): string {
  return uuid.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

/** Room/match ERROR messages are developer English from the realtime service; players see Chinese. */
const ROOM_ERROR_BY_MESSAGE: [RegExp, string][] = [
  [/^need at least (\d+) players/, '至少需要 $1 位玩家才能開始。'],
  [/^everyone must be ready/, '還有人沒按「準備」。'],
  [/^only the host can start/, '只有房主可以開始。'],
  [/^(cannot start now|match already started)/, '比賽已經開始了。'],
  [/^room is full/, '房間已滿。'],
  [/^room is closed/, '房間已關閉。'],
  [/^(deadline passed|no open question|stale question)/, '這題已經結束。'],
  [/^emote (limit reached|cooldown)/, '表情送太快了，稍等一下。'],
  [/^emotes are disabled/, '表情功能暫時關閉。'],
  [/^it is not your turn/, '還沒輪到你。'],
  [/^too many attempts this turn/, '這回合試太多次了，想好再送，或選擇放棄。'],
  [/^slow down/, '送太快了，稍等一下。'],
  [/^answer too long/, '答案太長了。'],
  [/^no turn is open/, '現在不能作答。'],
  [/^category survival is disabled/, '逛三園暫時關閉。'],
];
export function roomStartBlock(
  phase: string,
  players: readonly { userId: string; connected: boolean; ready: boolean }[],
  host: string | null,
  entry?: string,
) {
  if (phase !== 'LOBBY') return '正在準備對局…';
  const present = players.filter((p) => p.connected);
  if (present.length < 2) return '等待好友加入（至少 2 人）';
  const pending = present.filter((p) => p.userId !== host && !p.ready);
  if (pending.length) return `等待 ${pending.length} 人準備`;
  if (entry && entry !== 'HELD') return entry === 'CLAIMING' ? '確認付款中…' : '請先支付全房入場費';
  return null;
}
const ROOM_ERROR_BY_CODE: Record<string, string> = {
  ENTRY_REQUIRED: '請先由一人支付全房入場費。',
  MODE_DISABLED: '這個玩法目前未開放，請改選其他模式。',
  QUOTE_EXPIRED: '報價已過期，請重新取得。',
  INSUFFICIENT_PLAY_CREDIT: '靈感不足，可以請其他玩家支付。',
  POOL_UNAVAILABLE: '題庫暫時不足，這一局無法開始。',
  FORBIDDEN: '你不在這個房間裡。',
  RATE_LIMITED: '操作太頻繁，請稍後。',
  VALIDATION_FAILED: '訊息格式不符，請更新 App。',
  ANSWER_MODE_MISMATCH: '作答方式不符，請更新 App。',
  INVALID_ANSWER_PAYLOAD: '答案格式不正確。',
};

export function roomErrorText(code: string, message: string): string {
  if (code === 'POOL_UNAVAILABLE') return ROOM_ERROR_BY_CODE.POOL_UNAVAILABLE!;
  for (const [re, text] of ROOM_ERROR_BY_MESSAGE) {
    const m = re.exec(message);
    if (m) return text.replace('$1', m[1] ?? '');
  }
  return ROOM_ERROR_BY_CODE[code] ?? '操作無法完成，請再試一次。';
}

/** A refused ticket renewal (no longer a member, room closed, banned…) ends reconnecting; transient trouble retries. */
export function renewalIsFinal(code: string): boolean {
  return !['NETWORK', 'RATE_LIMITED', 'TEMPORARY_UNAVAILABLE', 'INTERNAL', 'MAINTENANCE'].includes(code);
}

/** Players named by a PLAYER_LOCKED payload: `userIds` (one or a batch), or a single `userId` from an older server. */
export function lockedUserIds(payload: Record<string, unknown>): string[] {
  if (Array.isArray(payload.userIds)) return payload.userIds.filter((u): u is string => typeof u === 'string');
  return typeof payload.userId === 'string' ? [payload.userId] : [];
}

/**
 * The ranked queue can ask the client to echo a nonce so it can time the round trip itself (ADR 0025). Returns the
 * nonce to echo in PING.probe, or null. Only well-formed nonces are echoed; the client never reports a time of its own.
 */
export function queueProbe(msg: { type: string; payload: unknown }): string | null {
  if (msg.type !== 'QUEUE_STATUS' || typeof msg.payload !== 'object' || msg.payload === null) return null;
  const probe = (msg.payload as { probe?: unknown }).probe;
  return typeof probe === 'string' && /^[A-Za-z0-9_-]{8,32}$/.test(probe) ? probe : null;
}

/** A socket is stale when nothing (a PONG or any other frame) has arrived for `timeoutMs`. */
export function isStale(lastHeardAt: number, now: number, timeoutMs: number): boolean {
  return now - lastHeardAt >= timeoutMs;
}
