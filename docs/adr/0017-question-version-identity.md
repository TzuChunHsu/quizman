# ADR 0017 — Question version identity is content-addressed

Status: accepted for engineering (no money, ranking or permission impact) · Date: 2026-12-11 · Tasks: KI-REV-01, T02A-04, handoff B01

## Context

The CMS derived `questionVersionId` from the question id, its editorial `version` number and only the explanation,
source and licence. Editing a prompt, an alias or an answer option changed the child id (prompt version or variant)
but not the question version id. `insertManifest` inserted children only when the parent version was new, so the
edited child was never written; the release then referred to a variant that did not exist, or quietly kept the old
content. `UNIQUE (question_id, version)` also made it impossible to publish two different contents under one label.

## Decision

1. **The CMS derives the version id from the whole playable content**: fact family, category, locale, region,
   explanation, source, licence, every prompt (type, text, media hash, instruction key) and every variant (mode,
   difficulty, ranked flag, options or canonical answer, aliases, negatives, profile, hints). Every prompt and
   variant id is derived from that version id plus the CMS row id, so a content edit produces a new version with
   all-new child ids. Reviewer, review date and validity window are not content: a re-review keeps every id.
2. **The API enforces it** (`services/api/src/services/releases.ts`). It stores `content_hash` (SHA-256 of the
   canonical question content without review metadata) on `content.question_versions` and, on publish:
   - known version id with the same hash → reused, no write;
   - known version id with a different hash, family or label → `CONFLICT` ("an edited question needs a new
     questionVersionId"), whole release refused, active release unchanged;
   - new version id that reuses any published prompt or variant id → `CONFLICT`;
   - a manifest with two versions of one question, or one child id used twice → `VALIDATION_FAILED`.
     Versions published before migration 0009 have no hash; the first republish of identical children fills it in once.
3. **Per-release review facts**: `verified_at`, `valid_from`, `valid_to` are copied to `content.release_variants`
   so a re-review is recorded per release and candidate loading can filter on them (KI-REV-07).
4. **Immutability in the database**: migration 0009 replaces the 0002 triggers with
   `content.forbid_content_mutation()` on question, prompt, variant, option, alias, negative and media rows. The only
   update it allows is the one-time `content_hash` backfill with every other column unchanged. Aliases and
   negatives were previously unguarded.
5. `(question_id, version)` is no longer unique; `version` is an editorial label shown in the CMS.

## Consequences

- An edit never mutates a published row, and a run pinned to an old release reads exactly the content it was
  played with (DB test `publish-identity.db.test.ts`).
- The first publish after this change re-derives ids for every question, so each existing question gets one new
  version row with the same label. Old rows stay for history. This is a one-time cost.
- Rolling back to an older release reuses its versions unchanged.

## Tests

- `services/api/test/publish-identity.db.test.ts` (10 cases): edited option, alias or prompt under the old id is
  refused; reused child id refused; edit as a new version publishes while release 1 stays readable; re-review
  recorded per release; duplicate versions and child ids rejected; wrong hash rejected; concurrent publish of one
  sequence has one winner; content rows immutable for the API role; legacy hash backfill.
- `infra/directus/extensions/ka-publish/src/manifest.test.js`: each playable field changes the version and variant
  ids; reviewer, review date and validity window do not.
