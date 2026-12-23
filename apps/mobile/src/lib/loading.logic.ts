/**
 * Loading tiers and progress (V5 Part E: E01–E07).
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
