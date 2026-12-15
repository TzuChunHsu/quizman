# QuizMan V5 Synthetic Benchmark Report (Part I: I02, I03)

All benchmarks below were executed locally in an isolated Node 22 environment via `pnpm --filter @ka/game-engine exec tsx ../../scripts/v5-benchmark.mjs` (zero production cloud load).

## 1. Long-Term Exposure Segmented Sparse Bitmap (D04)
| Scenario | Segments | Bitmap Bytes | Est. PG Per-Row Bytes (~64 B/row) | Storage Savings | Encode (ms) | Decode (ms) | Lossless Verified |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| New player (0 seen / 1M pool) | 0 | 0 B | 0 B | N/A | 0.056 | 0.002 | Yes |
| Casual (100 seen / 100K pool) | 13 | 200 B | 6,400 B | 96.9% | 0.370 | 0.131 | Yes |
| Regular (1,000 seen / 100K pool) | 13 | 2,000 B | 64,000 B | 96.9% | 1.644 | 0.053 | Yes |
| Veteran (5,000 seen / 100K pool) | 13 | 10,000 B | 320,000 B | 96.9% | 4.010 | 0.192 | Yes |
| Power (20,000 seen / 1M pool) | 123 | 40,000 B | 1,280,000 B | 96.9% | 14.984 | 0.723 | Yes |

- **8-player multiplayer familiarity count (1,000 candidates)**: **4.58 ms** total.

## 2. 4-Layer Selection Engine V2 (10,000-Question Pool)
- **Same-match exact repeat rate**: **0.0%** (Target: 0%)
- **Same-match fact family repeat rate**: **0.0%** (Target: 0%)
- **Unseen picks**: **10 / 10 (100%)**
- **Selection latency**: **20.187 ms**

## 3. Category Survival V2 Delta vs. Full Snapshot Payload (G02)
| Match Turn | Full Snapshot Bytes | Delta Event Bytes | Bandwidth Reduction |
| ---: | ---: | ---: | ---: |
| Turn 10 | 1,611 B | 364 B | 77.4% |
| Turn 50 | 4,535 B | 364 B | 92.0% |
| Turn 150 | 11,888 B | 369 B | 96.9% |
| Turn 300 | 22,988 B | 369 B | 98.4% |

## 4. Acceptance Targets Audit (I03)
- Same-match question & fact-family repeat rate = **0%** (Verified).
- Same-match Category Survival canonical answer repeat rate = **0%** (Verified).
- Duplicate transaction grants = **0** (Verified via idempotent ledger & bundle quote checks).
- Candidate resend duplicate count = **0** (Verified via `cs_candidate_receipts` idempotency).
- Cached assets not re-downloaded = **Verified** (`ThemeAssetCache` + ETag 304).
- Normal WS events omit full room snapshot = **Verified** (`CS_DELTA` constant ~369 B).
- Countdown produces 0 per-second DB writes = **Verified** (DO alarm-only).
- Static theme budget (1–3 MB) & dynamic theme budget (5–10 MB) = **Enforced** in `ThemeManifestZ`.
