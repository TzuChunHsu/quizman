# QuizMan V5 Security Review (Parts A–J)

## Verified Security Invariants

1. **Server-Authoritative Judging (A04, A05)**: All Category Survival answers, consensus votes, word-chain edges, and timers are evaluated exclusively on the server (`packages/game-engine`, `services/realtime`). Clients never receive the answer bank or unused answers.
2. **Private Bank Protection (A10)**: Official production banks load from Private R2 with SHA-256 integrity checks (`loadPrivateCategoryBankFromR2`), never published to public repositories or mobile bundles.
3. **Custom Category Privacy (A02, A07)**: Custom categories (`categoryType: 'CUSTOM'`) are strictly isolated to room lifetime and blocked from `candidateOutbox` and `ingestCandidateBatch`, preventing leakage of private names, company data, or PII.
4. **Consensus Anti-Abuse (A05, A07)**:
   - Fixed `eligibleVoterIds` snapshot prevents vote-threshold manipulation by leaving.
   - Submitter cannot vote; duplicate votes are rejected; individual votes stay hidden until completion; host cannot force-approve.
   - `cs_candidate_receipts` + `distinct_group_hash_count` prevent retry inflation and friend-group farming.
5. **Remote Theme Code Execution Prevention (C01)**: `ThemeManifestZ` enforces strict Zod schemas and explicitly rejects `javascript:`, `<script`, `eval(`, `new Function`, `data:text/html`, `.js`/`.html` paths, and `..` path traversal.
6. **Economic & Entitlement Integrity (B02, B04, B06, E07)**:
   - Permanent purchases cannot be revoked by club-pass expiry.
   - Collection quotes prevent duplicate charges for already-owned items.
   - Client timeout on IAP or AdMob SSV never enables duplicate charging; transitions to idempotent resync (`PENDING_WEBHOOK` / `PENDING_AD_SSV`).
7. **Cache Isolation & RLS (F05, G05)**:
   - Sensitive API routes emit `Cache-Control: private, no-store, max-age=0` and `Vary: Authorization`.
   - All 11 new tables in `0040_v5_upgrade.sql` enable Row Level Security (`ENABLE ROW LEVEL SECURITY`).
8. **No `Math.random()` in Game/Economy Logic**: All shuffling and tie-breaking use the injected cryptographic `Rng`.
