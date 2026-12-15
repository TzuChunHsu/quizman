/**
 * Unified Loading, Error & Transaction Recovery State Machine (V5 Part E: E01–E07).
 *
 * Thresholds (E03):
 * - 0–200ms: IMMEDIATE (render content directly without spinner flicker)
 * - 200ms–1s: SUBTLE (lightweight indicator)
 * - 1s–3s: SKELETON (skeleton or standard loading)
 * - 3s–10s: STATUS (explicit processing message)
 * - >10s: TIMEOUT_RECOVERY (offer retry, cancel, or keep waiting — never infinite silent loading)
 *
 * Never fabricates download progress percentages; unknown progress is always indeterminate.
 */

export type LoadingTier = 'IMMEDIATE' | 'SUBTLE' | 'SKELETON' | 'STATUS' | 'TIMEOUT_RECOVERY';

export function resolveLoadingTier(elapsedMs: number): LoadingTier {
  if (elapsedMs < 200) return 'IMMEDIATE';
  if (elapsedMs < 1_000) return 'SUBTLE';
  if (elapsedMs < 3_000) return 'SKELETON';
  if (elapsedMs < 10_000) return 'STATUS';
  return 'TIMEOUT_RECOVERY';
}

export type TransactionRecoveryState =
  | 'IDLE'
  | 'SUBMITTING'
  | 'PENDING_WEBHOOK'
  | 'PENDING_AD_SSV'
  | 'CONFIRMED'
  | 'REFUNDED'
  | 'NEEDS_RESYNC';

/**
 * Resolve UI guidance for a payment or rewarded-ad transaction (E07).
 * A client-side network timeout NEVER marks a submitted purchase as failed or allows double-charging;
 * it transitions to PENDING_WEBHOOK / NEEDS_RESYNC so the user can safely resync entitlements.
 */
export function transitionTransactionOnTimeout(
  current: TransactionRecoveryState,
  kind: 'IAP' | 'AD_SSV',
): { nextState: TransactionRecoveryState; allowRetryCharge: boolean; messageZhTW: string } {
  if (current === 'SUBMITTING') {
    if (kind === 'IAP') {
      return {
        nextState: 'PENDING_WEBHOOK',
        allowRetryCharge: false,
        messageZhTW: '交易確認中，請勿重複扣款。若稍後未入帳可點擊重新同步權益。',
      };
    }
    return {
      nextState: 'PENDING_AD_SSV',
      allowRetryCharge: false,
      messageZhTW: '廣告獎勵核對中，系統收到回傳後會自動補發。',
    };
  }
  return {
    nextState: current === 'CONFIRMED' ? 'CONFIRMED' : 'NEEDS_RESYNC',
    allowRetryCharge: false,
    messageZhTW: '可點擊重新同步確認最新餘額與權益。',
  };
}

export interface ProgressView {
  indeterminate: boolean;
  /** Only present when byte totals are genuinely known (0..1). Never fabricated. */
  ratio: number | null;
}

export function computeRealProgress(loadedBytes: number | null, totalBytes: number | null): ProgressView {
  if (loadedBytes === null || totalBytes === null || totalBytes <= 0 || loadedBytes < 0) {
    return { indeterminate: true, ratio: null };
  }
  return { indeterminate: false, ratio: Math.max(0, Math.min(1, loadedBytes / totalBytes)) };
}
