# ADR 0026: Record multiplayer exposure at question opening

**Status:** Proposed. Supersedes ADR 0007 for plans that produce signed opening evidence.

## Decision

Creating a room plan is not evidence that its questions appeared. Keep the existing compact immutable plan and send each player's opening prefix in the signed settlement; build recent exposures from its ordered choices and pinned membership in the settlement transaction. Preserve the pinned release flag for bitmap persistence. The existing settlement inbox makes a retry of the same outcome a no-op. Older signed payloads without opening evidence remain valid and do not produce new exposures; for older stored plan formats, only preexisting rows supported by the signed opening prefix can be retained when that evidence is supplied.

The account deletion job clears both recent and bitmap storage. Exposure writers verify and lock the same profile tombstone row, so a delayed settlement cannot recreate exposure after authorization is revoked. Existing ledger and financial scopes are unchanged.

## Alternatives and limits

A per-question write from the room would capture events earlier but add an API call and DB traffic during each game. Keeping plan reservations saves a late read but produces false exclusions when a room never opens. A signed settlement is cheaper and avoids marking unopened questions. It cannot prove an individual handset rendered a message or represent noncontiguous connection gaps; a future change for exact per-player delivery should use versioned opening masks, not reinterpret old prefixes. Never infer historical proof from the active release or backfill ambiguous rows without provenance.

## Compatibility and checks

No database migration changes, dependencies, flags or pricing changes are required. The statements use the existing game schema and the historical membership-owner fallback. Test pre-opening resets, concurrent plan reads, an aborted ROOM/RANKED round, signed idempotent retry, and account deletion with delayed bitmap writes. Before any main merge, verify the deployment guard and simultaneous API/Realtime compatibility. A rollback can restore the prior plan-time behavior; do not use newly measured catalog savings to justify activating the separate ordinal feature.
