/**
 * Anti-Repetition V2 Long-Term Exposure & Daily Selection Telemetry Service (Part D: D03, D04, D06, D07).
 *
 * Key invariants:
 * - Exposure is recorded ONLY when a question is actually revealed to the player (D06), never on room creation or prefetch.
 * - Uses segmented sparse compressed bitmaps (`@ka/game-engine`) with zero allocation for new players.
 * - Concurrency-safe segment merges (`mergeEncodedSegments` is commutative, associative, and idempotent).
 * - Graceful fallback when hosted DB is still on migration 0026 (missing V5 tables never crash gameplay).
 * - Telemetry writes ONLY daily aggregated counters (`selection_telemetry_daily`), zero per-selection permanent rows.
 */
import {
  encodeExposureIds,
  mergeEncodedSegments,
  type EncodedSegment,
  type SelectionResult,
} from '@ka/game-engine';
import type { GameConfig } from '@ka/shared';

export interface LongTermExposureStore {
  getSegments(userId: string, segmentIds: number[]): Promise<Map<number, EncodedSegment>>;
  putSegments(userId: string, segments: EncodedSegment[]): Promise<void>;
}

/**
 * Record revealed fact-family exposure IDs into a player's segmented sparse bitmap (D04, D06).
 * Safe against concurrent updates and duplicate retries (pure bitwise union).
 */
export async function recordRevealExposures(
  cfg: GameConfig,
  userId: string,
  revealedExposureIds: readonly number[],
  store: LongTermExposureStore,
): Promise<{ updatedSegments: number; skippedByFlag: boolean }> {
  if (!cfg.flags.longTermExposure || !revealedExposureIds.length) {
    return { updatedSegments: 0, skippedByFlag: !cfg.flags.longTermExposure };
  }
  const incoming = encodeExposureIds(revealedExposureIds);
  const segIds = [...incoming.keys()];
  const existing = await store.getSegments(userId, segIds);
  const toWrite: EncodedSegment[] = [];
  for (const [segId, inc] of incoming) {
    const prev = existing.get(segId);
    if (!prev) {
      toWrite.push(inc);
    } else {
      const merged = mergeEncodedSegments(prev, inc);
      if (merged.bitCount !== prev.bitCount) {
        toWrite.push(merged);
      }
    }
  }
  if (toWrite.length) {
    await store.putSegments(userId, toWrite);
  }
  return { updatedSegments: toWrite.length, skippedByFlag: false };
}

export interface SelectionTelemetryDelta {
  dayKey: string;
  mode: string;
  topicId: string;
  difficulty: string;
  market: string;
  questionPicks: number;
  exactRepeats: number;
  familyRepeats: number;
  unseenPicks: number;
  recentRepeats: number;
  fallbackOccurred: boolean;
  poolExhausted: boolean;
  familiarityImbalanceBps: number;
  latencyMs: number;
}

/** Build a compact daily telemetry increment from a SelectionResult (D07). */
export function buildSelectionTelemetryDelta(
  meta: { dayKey: string; mode: string; topicId?: string; difficulty?: string; market?: string; latencyMs: number },
  result: SelectionResult | null,
): SelectionTelemetryDelta {
  if (!result) {
    return {
      dayKey: meta.dayKey,
      mode: meta.mode,
      topicId: meta.topicId ?? '',
      difficulty: meta.difficulty ?? 'ALL',
      market: meta.market ?? 'TW',
      questionPicks: 0,
      exactRepeats: 0,
      familyRepeats: 0,
      unseenPicks: 0,
      recentRepeats: 0,
      fallbackOccurred: false,
      poolExhausted: true,
      familiarityImbalanceBps: 0,
      latencyMs: Math.max(0, Math.round(meta.latencyMs)),
    };
  }
  const qSet = new Set<string>();
  const fSet = new Set<string>();
  let exactRepeats = 0;
  let familyRepeats = 0;
  for (const p of result.picks) {
    if (qSet.has(p.questionId)) exactRepeats++;
    else qSet.add(p.questionId);
    if (fSet.has(p.factFamilyId)) familyRepeats++;
    else fSet.add(p.factFamilyId);
  }
  return {
    dayKey: meta.dayKey,
    mode: meta.mode,
    topicId: meta.topicId ?? '',
    difficulty: meta.difficulty ?? 'ALL',
    market: meta.market ?? 'TW',
    questionPicks: result.picks.length,
    exactRepeats,
    familyRepeats,
    unseenPicks: result.unseenCount,
    recentRepeats: result.relaxedCount,
    fallbackOccurred: result.fallbackReason !== null,
    poolExhausted: false,
    familiarityImbalanceBps: result.familiarityImbalanceBps,
    latencyMs: Math.max(0, Math.round(meta.latencyMs)),
  };
}
