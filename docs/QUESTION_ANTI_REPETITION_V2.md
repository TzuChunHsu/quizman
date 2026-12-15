# Intelligent Question Anti-Repetition V2 (Part D)

## 4-Layer Selection Hierarchy (D02)

Implemented in `packages/game-engine/src/selection.ts`:

1. **Layer 1 — Same Match Hard Exclusion**: `excludeQuestionIds` and `excludeFamilies` are never relaxed (0.0% same-match exact & fact-family repeat rate).
2. **Layer 2 — Recent Exposure Exclusion**: Excludes recently seen questions/families (CMS-configurable up to `recentGlobal=200`, `recentPerTopic=100`).
3. **Layer 3 — Long-Term Exposure**: Prioritizes unseen knowledge points using segmented sparse compressed bitmaps synced cross-device (`game.player_long_term_exposures`), keyed by stable never-reused numeric IDs (`game.fact_family_exposure_ids`).
4. **Layer 4 — Controlled Fallback**: When unseen supply cannot satisfy difficulty/category quotas, relaxes Layer 3 (lowest multiplayer seen ratio first -> `LONG_TERM_EXPOSURE_RELAXED`) before Layer 2 (oldest-first -> `RECENT_EXPOSURE_RELAXED`), recording `fallbackReason` and `familiarityImbalanceBps`.

## Mode-Specific Strategies (D05)

`selectQuestionsForMode` enforces:

- **CLASSIC / TOPIC**: Full 4-layer unseen prioritization.
- **RANKED / FRIEND_ROOM**: Multiplayer familiarity balancing (`countMultiplayerExposure`) instead of naive full-union exclusion, preventing pool exhaustion in 8-player rooms while minimizing familiarity asymmetry.
- **DAILY**: Strips personal exposure so every player in the same market/ruleset receives identical questions.
- **WRONG_REVIEW**: Clears Layers 2 & 3 to allow deliberate practice on missed questions while keeping Layer 1 same-match uniqueness.

## Segmented Sparse Compressed Bitmap (D04)

Implemented in `packages/game-engine/src/exposure-bitmap.ts`:

- Partitions numeric exposure IDs into 8,192-bit segments (`segmentId = id >>> 13`).
- Brand-new players allocate **0 bytes**.
- Automatically switches between sorted `Uint16` sparse lists (`<= 512` bits/segment) and 1,024-byte dense bitsets (`> 512` bits/segment).
- Commutative, associative, idempotent `mergeEncodedSegments` guarantees safe concurrent cross-device updates with zero PostgreSQL extension dependencies.

## Reveal-Time Recording & Telemetry (D06, D07)

- `services/api/src/services/exposure-v2.ts` (`recordRevealExposures`) writes exposures only when questions are revealed to the player (never on prefetch/room creation), gated by `flags.longTermExposure` (default `false`).
- Daily aggregated telemetry (`game.selection_telemetry_daily`) tracks exact/family repeat rates, unseen rate, fallback rate, exhaustion, familiarity imbalance, and latency without creating per-selection rows.
