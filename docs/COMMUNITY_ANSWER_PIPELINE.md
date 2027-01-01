# Community Answer Collection Pipeline (V5)

## Eligibility Gate (A07)

An accepted answer enters the Durable Object persistent candidate outbox (`candidateOutbox`) ONLY when all conditions hold:

1. Official system category (`categoryId !== 'custom'`) with `categoryType === 'OPEN'`.
2. `validationMode === 'SYSTEM_CONSENSUS'` and `flags.csCommunityCollection === true`.
3. Not already in the pinned official bank or banned/confusable list.
4. Unanimously accepted by all eligible voters.
5. Passes server-side content safety check (`isContentSafeAnswer`: rejects URLs, emails, phone/PII patterns, markup).

## Persistence & Idempotency (A07, F04)

- `services/realtime/src/room-do.ts` buffers eligible items in a bounded persistent outbox and emits `CS_CANDIDATES_FLUSH` at match end (zero per-turn PostgreSQL writes). It schedules retries until the room-terminal + 24-hour privacy deadline, including when unrelated room effects still need to retry.
- `services/api/src/services/cs-candidates.ts` (`ingestCandidateBatchPg`) checks `game.cs_candidate_receipts` (`receipt_key` PK) before upserting `game.cs_candidate_answers` (`UNIQUE(category_id, normalized_answer)`). Retries and duplicate deliveries produce **0** duplicate count increments. The PostgreSQL `expires_at` default is 30-day metadata, not an active cleanup policy. Receipts still carry replay, match, and group evidence after that date and are not pruned by lifecycle jobs.
- `distinct_group_hash_count` tracks unique participant-group hashes so repeated matches by the same friends cannot farm review trust.

## Three-Layer Deduplication (A08)

1. **Normalized Text Deduplication**: NFKC, case-folding, punctuation/whitespace normalization (`default-v1`).
2. **Canonical Entity Deduplication**: Checks against pinned bank aliases, synonyms, and regional variants (e.g., 番茄 / 西紅柿 / 西红柿 / tomato).
3. **Semantic Duplicate Review**: `checkCandidateAgainstBank` surfaces potential canonical overlap hints for CMS human reviewers; ambiguous terms are NEVER auto-merged or judged via per-turn paid AI API calls.

## Directus CMS Review & Private R2 Banks (A09, A10)

- Candidates reaching `distinct_match_count >= 5` AND `distinct_account_count >= 10` qualify for high-priority review (`NEEDS_REVIEW`). This threshold prioritizes review only and NEVER auto-publishes.
- Production answer banks are stored in Private R2 (`category-banks/v<version>/<categoryId>.json`) and loaded via `loadPrivateCategoryBankFromR2` with SHA-256 integrity verification. Running games pin `bankVersion` at start so mid-match publishes never alter judging.
