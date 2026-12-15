/**
 * Anti-Repetition V2 Long-Term Exposure & Daily Selection Telemetry Service (Part D: D1–D5).
 *
 * Key invariants:
 * - Exposure is recorded ONLY when a question is actually revealed to the player (D1), never on room creation or prefetch.
 * - Uses segmented sparse compressed bitmaps (`@ka/game-engine`) with zero allocation for new players.
 * - Atomic PostgreSQL persistence (`recordRevealExposuresPg`) uses a sorted-key `SELECT ... FOR UPDATE`
 *   transaction so concurrent writes never lose updates or deadlock.
 * - V5 features require the current development schema before activation; missing tables are deployment errors.
 * - Telemetry writes ONLY daily aggregated counters (`selection_telemetry_daily`), zero per-selection permanent rows.
 */
import type { AnySql, Sql, TxSql } from '@ka/db';
import {
  decodeLocalBits,
  encodeExposureIds,
  EXPOSURE_SEGMENT_BITS,
  hasExposureId,
  mergeEncodedSegments,
  type EncodedSegment,
  type SegmentEncoding,
  type SelectionResult,
} from '@ka/game-engine';
import type { GameConfig } from '@ka/shared';

export interface LongTermExposureStore {
  getSegments(userId: string, segmentIds: number[]): Promise<Map<number, EncodedSegment>>;
  putSegments(userId: string, segments: EncodedSegment[]): Promise<void>;
}

/**
 * Record revealed fact-family exposure IDs into a player's segmented sparse bitmap (abstract store).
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

/**
 * Resolve (or stably allocate) numeric exposure IDs for fact families (D2).
 * Retired IDs are never reused because `exposure_id` is `GENERATED ALWAYS AS IDENTITY` and `fact_family_id` is unique.
 */
export async function resolveOrCreateExposureIdsPg(
  sql: AnySql,
  factFamilyIds: readonly string[],
): Promise<Map<string, number>> {
  const unique = [...new Set(factFamilyIds.filter((x) => x.length > 0))].sort();
  const out = new Map<string, number>();
  if (!unique.length) return out;
  await sql`
    INSERT INTO game.fact_family_exposure_ids (fact_family_id)
    SELECT unnest(${unique}::text[])
    ON CONFLICT (fact_family_id) DO NOTHING
  `;
  const rows = await sql<{ fact_family_id: string; exposure_id: string | number }[]>`
    SELECT fact_family_id, exposure_id
    FROM game.fact_family_exposure_ids
    WHERE fact_family_id = ANY(${unique}::text[])
  `;
  for (const r of rows) out.set(r.fact_family_id, Number(r.exposure_id));
  return out;
}

/** Load segmented exposure bitmaps for a player from PostgreSQL. */
export async function loadPlayerExposureSegmentsPg(
  sql: Sql,
  userId: string,
  segmentIds?: readonly number[],
): Promise<Map<number, EncodedSegment>> {
  const out = new Map<number, EncodedSegment>();
  const rows =
    segmentIds && segmentIds.length > 0
      ? await sql<{ segment_id: number; encoding: number; payload: Buffer; bit_count: number }[]>`
          SELECT segment_id, encoding, payload, bit_count
          FROM game.player_long_term_exposures
          WHERE user_id = ${userId}::uuid AND segment_id = ANY(${[...segmentIds]}::integer[])
        `
      : await sql<{ segment_id: number; encoding: number; payload: Buffer; bit_count: number }[]>`
          SELECT segment_id, encoding, payload, bit_count
          FROM game.player_long_term_exposures
          WHERE user_id = ${userId}::uuid
        `;
  for (const r of rows) {
    out.set(r.segment_id, {
      segmentId: r.segment_id,
      encoding: r.encoding as SegmentEncoding,
      payload: new Uint8Array(r.payload.buffer, r.payload.byteOffset, r.payload.byteLength),
      bitCount: r.bit_count,
    });
  }
  return out;
}

/** Read existing exposure IDs and bitmaps without allocating IDs for unrevealed questions. */
export async function loadLongTermSelectionInputs(
  sql: AnySql,
  cfg: GameConfig,
  userIds: readonly string[],
  factFamilyIds: readonly string[],
): Promise<{ longTermSeenFamilies?: Set<string>; playerSeenCounts?: Map<string, number>; playerCount?: number }> {
  if (!cfg.flags.longTermExposure || !userIds.length || !factFamilyIds.length) return {};
  const users = [...new Set(userIds)];
  const families = [...new Set(factFamilyIds)];
  if (families.length > 2_048) return loadHistoryFirst(sql, users, families);
  const ids = await sql<{ fact_family_id: string; exposure_id: number | string }[]>`
    SELECT fact_family_id, exposure_id FROM game.fact_family_exposure_ids
    WHERE fact_family_id = ANY(${families}::text[])
  `;
  if (!ids.length) return {};
  const segmentIds = [...new Set(ids.map((r) => Math.floor(Number(r.exposure_id) / EXPOSURE_SEGMENT_BITS)))];
  const rows = await sql<
    { user_id: string; segment_id: number; encoding: number; payload: Buffer; bit_count: number }[]
  >`
    SELECT user_id, segment_id, encoding, payload, bit_count FROM game.player_long_term_exposures
    WHERE user_id = ANY(${users}::uuid[]) AND segment_id = ANY(${segmentIds}::integer[])
  `;
  const byUser = new Map<string, Map<number, EncodedSegment>>();
  for (const r of rows) {
    let segments = byUser.get(r.user_id);
    if (!segments) {
      segments = new Map();
      byUser.set(r.user_id, segments);
    }
    segments.set(r.segment_id, {
      segmentId: r.segment_id,
      encoding: r.encoding as SegmentEncoding,
      payload: new Uint8Array(r.payload.buffer, r.payload.byteOffset, r.payload.byteLength),
      bitCount: r.bit_count,
    });
  }
  const playerSeenCounts = new Map<string, number>();
  for (const r of ids) {
    let count = 0;
    for (const segments of byUser.values()) {
      if (hasExposureId(segments, Number(r.exposure_id))) count++;
    }
    if (count) playerSeenCounts.set(r.fact_family_id, count);
  }
  return { longTermSeenFamilies: new Set(playerSeenCounts.keys()), playerSeenCounts, playerCount: users.length };
}

/** For wide candidate pools, intersect with actual player history instead of transferring the whole catalog. */
async function loadHistoryFirst(sql: AnySql, users: string[], families: string[]) {
  const rows = await sql<{ segment_id: number; encoding: SegmentEncoding; payload: Buffer }[]>`
    SELECT segment_id, encoding, payload FROM game.player_long_term_exposures
    WHERE user_id = ANY(${users}::uuid[])
  `;
  if (!rows.length) return {};
  const seen = new Map<number, number>();
  for (const row of rows) {
    const offset = row.segment_id * EXPOSURE_SEGMENT_BITS;
    for (const bit of decodeLocalBits(row)) {
      const id = offset + bit;
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
  }
  if (!seen.size) return {};
  const useHistory = seen.size < families.length;
  const candidates = new Set(families);
  const ids = await sql<{ fact_family_id: string; exposure_id: number | string }[]>`
    SELECT fact_family_id, exposure_id FROM game.fact_family_exposure_ids
    WHERE ${useHistory ? sql`exposure_id = ANY(${[...seen.keys()]}::bigint[])` : sql`fact_family_id = ANY(${families}::text[])`}
  `;
  const playerSeenCounts = new Map<string, number>();
  for (const { fact_family_id, exposure_id } of ids) {
    const count = seen.get(Number(exposure_id));
    if (count && candidates.has(fact_family_id)) playerSeenCounts.set(fact_family_id, count);
  }
  return { longTermSeenFamilies: new Set(playerSeenCounts.keys()), playerSeenCounts, playerCount: users.length };
}

/**
 * Atomic, concurrency-safe PostgreSQL persistence for revealed exposures (D3).
 * Acquires row locks in ascending `segment_id` order (`SELECT ... FOR UPDATE`) inside a single
 * transaction so concurrent reveal writes to the same player segment never lose bits or deadlock.
 */
export async function recordRevealExposuresPg(
  sql: Sql,
  cfg: GameConfig,
  userId: string,
  revealedExposureIds: readonly number[],
): Promise<{ updatedSegments: number; skippedByFlag: boolean }> {
  return sql.begin((tx) => mergeRevealExposuresTx(tx, cfg, userId, revealedExposureIds));
}

/** Used by callers that already own a transaction: the exposure and game update commit together. */
export async function mergeRevealExposuresTx(
  q: TxSql,
  cfg: GameConfig,
  userId: string,
  revealedExposureIds: readonly number[],
): Promise<{ updatedSegments: number; skippedByFlag: boolean }> {
  if (!cfg.flags.longTermExposure || !revealedExposureIds.length) {
    return { updatedSegments: 0, skippedByFlag: !cfg.flags.longTermExposure };
  }
  const incoming = encodeExposureIds(revealedExposureIds);
  const segIds = [...incoming.keys()].sort((a, b) => a - b);
  if (!segIds.length) return { updatedSegments: 0, skippedByFlag: false };

  let updatedSegments = 0;

  for (const segId of segIds) {
    const inc = incoming.get(segId)!;
    // Fast path: insert if absent. If another transaction inserted concurrently, DO NOTHING and lock below.
    const inserted = await q<{ segment_id: number }[]>`
      INSERT INTO game.player_long_term_exposures (user_id, segment_id, encoding, payload, bit_count, version)
      VALUES (${userId}::uuid, ${segId}, ${inc.encoding}, ${Buffer.from(inc.payload)}, ${inc.bitCount}, 1)
      ON CONFLICT (user_id, segment_id) DO NOTHING
      RETURNING segment_id
    `;
    if (inserted.length > 0) {
      updatedSegments++;
      continue;
    }

    // Row exists: acquire FOR UPDATE lock, merge losslessly, and write only if bitCount grew.
    const [locked] = await q<{ encoding: number; payload: Buffer; bit_count: number }[]>`
      SELECT encoding, payload, bit_count
      FROM game.player_long_term_exposures
      WHERE user_id = ${userId}::uuid AND segment_id = ${segId}
      FOR UPDATE
    `;
    if (!locked) continue;
    const prev: EncodedSegment = {
      segmentId: segId,
      encoding: locked.encoding as SegmentEncoding,
      payload: new Uint8Array(locked.payload.buffer, locked.payload.byteOffset, locked.payload.byteLength),
      bitCount: locked.bit_count,
    };
    const merged = mergeEncodedSegments(prev, inc);
    if (merged.bitCount !== prev.bitCount || merged.encoding !== prev.encoding) {
      await q`
        UPDATE game.player_long_term_exposures
        SET encoding = ${merged.encoding},
            payload = ${Buffer.from(merged.payload)},
            bit_count = ${merged.bitCount},
            version = version + 1,
            updated_at = now()
        WHERE user_id = ${userId}::uuid AND segment_id = ${segId}
      `;
      updatedSegments++;
    }
  }
  return { updatedSegments, skippedByFlag: false };
}

export interface FactExposureRow {
  user_id: string;
  fact_family_id: string;
}

/** Serialize exposure writes with the profile tombstone and account cleanup. */
export async function lockActiveExposureUsers(tx: TxSql, userIds: readonly string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await tx<{ user_id: string }[]>`
    SELECT user_id FROM game.profiles
    WHERE user_id = ANY(${userIds}::uuid[]) AND deleted_at IS NULL
    ORDER BY user_id FOR NO KEY UPDATE
  `;
  return new Set(rows.map((row) => row.user_id));
}

/** Store stable IDs and merge each player's bitmaps in a consistent lock order. */
export async function recordFactExposuresTx(tx: TxSql, cfg: GameConfig, rows: readonly FactExposureRow[]) {
  if (!cfg.flags.longTermExposure || !rows.length) return;
  const active = await lockActiveExposureUsers(tx, [...new Set(rows.map((row) => row.user_id))]);
  const eligible = rows.filter((row) => active.has(row.user_id));
  if (!eligible.length) return;
  const ids = await resolveOrCreateExposureIdsPg(
    tx,
    eligible.map((row) => row.fact_family_id),
  );
  const players = new Map<string, number[]>();
  for (const row of eligible) {
    const id = ids.get(row.fact_family_id);
    if (id === undefined) throw new Error('exposure identity missing');
    const current = players.get(row.user_id) ?? [];
    current.push(id);
    players.set(row.user_id, current);
  }
  for (const user of [...players.keys()].sort()) await mergeRevealExposuresTx(tx, cfg, user, players.get(user)!);
}

export interface SelectionTelemetryDelta {
  dayKey: string;
  mode: string;
  topicId: string;
  difficulty: string;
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

/** Build a compact daily telemetry increment from a SelectionResult (D04). */
export function buildSelectionTelemetryDelta(
  meta: {
    dayKey: string;
    mode: string;
    topicId?: string;
    difficulty?: string;
    latencyMs: number;
  },
  result: SelectionResult | null,
): SelectionTelemetryDelta {
  if (!result) {
    return {
      dayKey: meta.dayKey,
      mode: meta.mode,
      topicId: meta.topicId ?? '',
      difficulty: meta.difficulty ?? 'ALL',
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

/** Atomically accumulate daily selection telemetry into PostgreSQL (zero per-selection rows). */
export async function recordSelectionTelemetryPg(sql: AnySql, d: SelectionTelemetryDelta): Promise<void> {
  await sql`
    INSERT INTO game.selection_telemetry_daily (
      day_key, mode, topic_id, difficulty,
      selection_count, question_picks, exact_repeats, family_repeats,
      unseen_picks, recent_repeats, fallback_count, pool_exhaustion_count,
      familiarity_imbalance_bps_sum, latency_ms_sum
    ) VALUES (
      ${d.dayKey}::date, ${d.mode}, ${d.topicId}, ${d.difficulty},
      1, ${d.questionPicks}, ${d.exactRepeats}, ${d.familyRepeats},
      ${d.unseenPicks}, ${d.recentRepeats}, ${d.fallbackOccurred ? 1 : 0}, ${d.poolExhausted ? 1 : 0},
      ${d.familiarityImbalanceBps}, ${d.latencyMs}
    )
    ON CONFLICT (day_key, mode, topic_id, difficulty) DO UPDATE SET
      selection_count = game.selection_telemetry_daily.selection_count + 1,
      question_picks = game.selection_telemetry_daily.question_picks + ${d.questionPicks},
      exact_repeats = game.selection_telemetry_daily.exact_repeats + ${d.exactRepeats},
      family_repeats = game.selection_telemetry_daily.family_repeats + ${d.familyRepeats},
      unseen_picks = game.selection_telemetry_daily.unseen_picks + ${d.unseenPicks},
      recent_repeats = game.selection_telemetry_daily.recent_repeats + ${d.recentRepeats},
      fallback_count = game.selection_telemetry_daily.fallback_count + ${d.fallbackOccurred ? 1 : 0},
      pool_exhaustion_count = game.selection_telemetry_daily.pool_exhaustion_count + ${d.poolExhausted ? 1 : 0},
      familiarity_imbalance_bps_sum = game.selection_telemetry_daily.familiarity_imbalance_bps_sum + ${d.familiarityImbalanceBps},
      latency_ms_sum = game.selection_telemetry_daily.latency_ms_sum + ${d.latencyMs},
      updated_at = now()
  `;
}
