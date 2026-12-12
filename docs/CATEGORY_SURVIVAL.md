# Category Survival (逛三園)

Status: in development, behind `features.categorySurvival` (off). Owner policy P4 (docs/OWNER_DECISIONS.md) and the
Owner's 2026-12-12 spec, sections 23–26.

This document grows with the feature. Section 1 (the answer-bank format) is fixed now so content can be drafted in
parallel; later sections describe the room flow, realtime protocol, data model and tests.

## 1. Answer bank format

One JSON file per category, `content/category-bank/categories/<categoryId>.json`, UTF-8, two-space indent. A complete
example is `content/category-bank/example/fruits.json`. The TypeScript types and the validator live in
`packages/game-engine/src/category-bank.ts`; validate with `pnpm cs:validate` (exit code 1 on any error).

| Field                         | Type                                                  | Rule                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`               | number                                                | Always `1`.                                                                                                                                       |
| `categoryId`                  | string                                                | Lower-case ASCII slug `^[a-z0-9][a-z0-9-]{0,47}$`; equals the file name.                                                                          |
| `nameZh`, `nameEn`            | string                                                | Player-facing name (zh-TW) and English name.                                                                                                      |
| `difficulty`                  | `easy` \| `medium` \| `hard`                          |                                                                                                                                                   |
| `minAge`                      | 0 \| 7 \| 12 \| 15 \| 18                              | Lowest suitable player age.                                                                                                                       |
| `status`                      | `AI_DRAFT` \| `IN_REVIEW` \| `APPROVED` \| `REJECTED` | AI output is always `AI_DRAFT`. Only `APPROVED` banks can be played.                                                                              |
| `version`                     | integer ≥ 1                                           | Bump on every content change. A room pins the version it started with.                                                                            |
| `source`                      | `{ kind, notes }`                                     | `kind` is `AI_DRAFT`, `HUMAN` or `MIXED`. Notes say how items were produced and checked.                                                          |
| `reviewedBy`                  | string \| null                                        | A real reviewer only. Must be `null` for `AI_DRAFT`; required for `APPROVED`.                                                                     |
| `coverAssetId`, `iconAssetId` | string                                                | Asset ids from the art catalog, e.g. `cs-cover-fruits`.                                                                                           |
| `minPlayableAnswers`          | integer ≥ 20                                          | Below this the bank stays disabled.                                                                                                               |
| `answers[]`                   | object                                                | See below.                                                                                                                                        |
| `banned[]`                    | string[]                                              | Inputs never accepted in this category. Must not overlap an answer.                                                                               |
| `disputed[]`                  | object                                                | `{ text, decision: ACCEPT \| REJECT, answerId?, reason }`. An `ACCEPT` must already be an alias of `answerId`; a `REJECT` must not be any answer. |

Each answer:

| Field       | Rule                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| `id`        | Stable lower-case slug `^[a-z0-9][a-z0-9-]{0,63}$`, unique in the file, never reused for another item. |
| `canonical` | zh-TW text shown to players once accepted.                                                             |
| `aliases`   | Other accepted inputs: synonyms, regional names, simplified forms, English names, common variants.     |
| `note`      | Optional reviewer note, never shown to players.                                                        |

Judging rules (deterministic, server only):

- Inputs are normalised with profile `category-v1`: NFKC, all whitespace removed, approved punctuation stripped,
  Latin case folded, approved Taiwan variant characters mapped (same pipeline as typed quiz answers).
- After normalisation every canonical and alias text must map to exactly one answer id. A collision is a validation
  error, so synonyms can never count as two answers.
- A submission is `VALID` if it maps to an unused id, `DUPLICATE` if the id was already used in this game, and
  `INVALID` otherwise (`NOT_IN_CATEGORY`, `BANNED`, `EMPTY`, `MALFORMED`). There is no fuzzy, prefix or substring
  matching and no live AI judgement.
- Input limits are the shared typed-answer limits (64 scalars, 256 bytes; control and invisible characters rejected).
- The bank and unused answers are never sent to clients. Clients receive only the canonical text of accepted answers.

Content guidance for drafters:

- Prefer items most Taiwanese players would know; avoid brand names unless the category is about brands.
- List simplified-character forms and common English names as aliases so they map to the same id.
- Put plausible-but-wrong items (e.g. 番茄 in fruits) in `disputed` with a written decision.
- Leave `reviewedBy` null and `status` `AI_DRAFT`. Never mark AI content as reviewed.
