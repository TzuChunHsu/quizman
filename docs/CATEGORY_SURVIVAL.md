# Category Survival (逛三園)

Status: in development, behind `flags.categorySurvival` (off, KI-CFG-13). Owner policy P4 (docs/OWNER_DECISIONS.md) and the
Owner's 2026-12-12 spec, sections 23–26.

This document grows with the feature. Section 1 (the answer-bank format) is fixed now so content can be drafted in
parallel; later sections describe the room flow, realtime protocol, data model and tests.

## 1. Answer bank format

The format is defined in [content/category-bank/FORMAT.md](../content/category-bank/FORMAT.md): one JSON file per
category under `content/category-bank/categories/<id>.json`, with accepted answers (canonical, synonyms, aliases,
variants), confusables, banned values, provenance (`origin`, `sources`, `license`), human review state and the
publication gate. The 40 launch categories (2,974 answers) are AI drafts: `origin: AI_DRAFT`, `review: UNREVIEWED`,
`publishStatus: DRAFT`, `enabled: false`. Status and Owner steps: [QUESTION_BANK_STATUS.md](QUESTION_BANK_STATUS.md).

| Piece                                      | Where                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Authoring schema, capacity, gate, bundle   | `tools/question-bank/src/category-bank.ts`; run `pnpm cs:validate` (`--bundle <out.json>`) |
| Runtime types, normalisation, index, judge | `packages/game-engine/src/category-bank.ts` (the tools re-export the same judge)           |
| Capacity policy                            | `content/category-bank/capacity-policy.json`                                               |

Judging rules (deterministic, server only):

- A submission is normalised with the category's matcher `profile` (`default-v1` today, the same pipeline as typed
  quiz answers: NFKC, whitespace and approved punctuation handling, Latin case folding, approved Taiwan variant map).
- Every accepted value maps to exactly one answer id; collisions are a validation error and `buildCategoryIndex`
  refuses an ambiguous bank, so 番茄 and 西紅柿 count as one answer.
- Result: `VALID` (unused id), `DUPLICATE` (id already used in this game) or `INVALID` with reason
  `NOT_IN_CATEGORY`, `CONFUSABLE`, `BANNED`, `EMPTY` or `MALFORMED`. No fuzzy, prefix or substring matching and no
  live AI judgement. A rejection never resets the turn timer.
- Input limits are the shared typed-answer limits (64 scalars, 256 bytes; control and invisible characters rejected).
- The bank and unused answers are never sent to clients. Clients receive only the canonical text of accepted answers,
  and banned text is never echoed to other players.
- A room can use a category only when `bankPlayable` passes: `PUBLISHED`, `enabled`, `origin: HUMAN` with a named
  reviewer, not test data, and a nonempty bank with complete closed sets. Every published, eligible category supports 2–8 players. AI drafts can
  never be played until a person has reviewed and taken over the list.
- Cover and icon art ids follow `cs-cover-<id>` / `cs-icon-<id>` (art from the launch art workstream); a missing id
  falls back to `cs-cover-default`.
