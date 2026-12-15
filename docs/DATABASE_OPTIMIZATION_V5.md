# Database Optimization V5 (Part F)

## Continuity from V4 (F01)

V5 preserves all verified V4 optimizations (PRs #33–#44, `docs/DATABASE_OPTIMIZATION_V4.md`) including `solo-hot.ts` (~4.7–5.0 SQL round trips, ~1.9 KiB/question), exposure race fix, bounded Worker caches, and optional reusable question banks (`0039`). Hosted `quizman-staging` remains at migration `0026`; V5 adds forward-only `supabase/migrations/0040_v5_upgrade.sql` with safe runtime fallbacks.

### DBOPT-01..22 Status Carryover

- **Verified locally**: DBOPT-02 (ordinal sampling), DBOPT-04 (publish batching), DBOPT-09 (multiplayer exposure race fix), DBOPT-14 (weighted cache), DBOPT-15 (local backup restore), DBOPT-17 (storage/WAL report).
- **Gated on Owner hosted rollout**: DBOPT-10 (`flags.retentionV3`), DBOPT-11 (monthly analytics activation), DBOPT-15 (hosted restore drill), DBOPT-21 (automated provider quota feeds).

## Storage Responsibility Separation (F02, F03, F04)

- **Supabase PostgreSQL**: Accounts, wallet, ledger, entitlements, permanent vs club cosmetics, long-term compressed exposure segments, candidate answers, daily telemetry & player knowledge aggregates.
- **Cloudflare Durable Objects**: Live room state, turn timers, consensus votes, Answer Wall, bounded persistent candidate outbox (flushed once at match end — zero per-turn or per-second PostgreSQL writes).
- **Cloudflare R2**: Private versioned category banks (SHA-256 verified), theme assets, approved cosmetics, encrypted backups.
- **Mobile Local**: Content-hashed LRU asset cache (64 MiB cap), non-sensitive SWR cache, UI preferences.

## V5 Schema & Compression Gains (F05, F06, F07)

- `game.player_long_term_exposures` reduces long-term exposure storage by **96.9%** vs per-exposure PostgreSQL rows (200 B for 100 seen items, 2 KB for 1,000 seen items, 10 KB for 5,000 seen items; 0 B for new players).
- `game.selection_telemetry_daily` and `game.player_knowledge_aggregates` (Daily/Monthly/Lifetime) support radar charts, monthly reports, and annual recaps without retaining raw per-question analytics rows forever.
- New V5 ephemeral tables (`cs_candidate_receipts` 30-day TTL) stay behind `flags.retentionV5=false` until hosted backup/restore verification passes (F08).
