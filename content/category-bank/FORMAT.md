# Category Answer Bank format (schema v1)

Status: adopted as the Category Survival bank format (schema v1) on 2026-12-12.

The bank backs the Category Survival friend-room mode (逛三園): players take turns naming members of a category, and
the server judges each answer deterministically against a pinned category version.

## Files

| Path                                                                  | Purpose                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------- |
| `content/category-bank/categories/<id>.json`                          | One category per file. The file name must equal `id`.   |
| `content/category-bank/capacity-policy.json`                          | Minimum answer counts used by the capacity check.       |
| `tools/question-bank/src/category-bank.ts`                            | Zod schema, validator, capacity check, reference judge. |
| `pnpm cs:validate` (`pnpm --filter @ka/question-bank run categories`) | Validates every category and prints a capacity table.   |
| `... run categories --bundle <out.json>`                              | Writes an import bundle (see below).                    |

## Category fields

| Field                         | Meaning                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| `schemaVersion`               | Always `1` for this format.                                                                      |
| `id`                          | Stable kebab-case id (≤48 chars). Never reused for a different category.                         |
| `nameZhTW`, `nameEn`          | Display names.                                                                                   |
| `boundaryZhTW`                | What counts and what does not. Shown to reviewers; may be shown to players as rules text.        |
| `difficulty`                  | `EASY` / `NORMAL` / `HARD`. Drives the open-set capacity minimum.                                |
| `ageRating`                   | `ALL` / `12+` / `16+`.                                                                           |
| `coverAssetId`, `iconAssetId` | Art asset ids, `null` until art exists.                                                          |
| `profile`                     | Matcher normalisation profile (`default-v1` from `@ka/game-engine`).                             |
| `closedSet`                   | `{ expectedTotal, asOf }` for finite lists (U.S. states, elements), otherwise `null`.            |
| `volatile`                    | `true` when membership changes over time (metro stations, singers): schedule re-review.          |
| `sources[]`                   | `{ text, url? }`. AI drafts carry `待查證：…` placeholders until a reviewer checks a source.     |
| `license`                     | Content licence. `TBD-*` blocks publication.                                                     |
| `origin`                      | `HUMAN` / `AI_DRAFT` / `PLACEHOLDER`.                                                            |
| `isTestData`                  | `true` for fixtures and synthetic content. Test data can never be published.                     |
| `review`                      | `{ status: UNREVIEWED / IN_REVIEW / APPROVED / REJECTED, reviewer, reviewedAt }`.                |
| `publishStatus`               | `DRAFT` / `PUBLISHED` / `RETIRED`.                                                               |
| `enabled`                     | Whether rooms may pick it. Only a `PUBLISHED` category may be enabled.                           |
| `version`                     | Integer, bumped on every content change after publication.                                       |
| `answers[]`                   | Accepted answers (below).                                                                        |
| `confusables[]`               | `{ value, reason }`: plausible but wrong inputs (e.g. `新竹` when the list needs 新竹市/新竹縣). |
| `banned[]`                    | `{ value, reason }`: inputs that must never be accepted or echoed (vulgar puns, slurs).          |

## Answer fields

| Field       | Meaning                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `id`        | `<category-id>.<4+ digits>`. Append-only: never renumber or reuse an id, so game logs stay readable.    |
| `canonical` | The zh-TW form shown in results.                                                                        |
| `synonyms`  | Other zh-TW names for the same member (番茄 / 西紅柿).                                                  |
| `aliases`   | Non-Chinese forms (English names, symbols such as `fe`).                                                |
| `variants`  | Simplified Chinese and regional spellings. The matcher has no simplified→traditional map, so these must |
|             | be listed explicitly.                                                                                   |
| `note`      | Reviewer note (disputed membership, variety names, political wording). Never shown to players.          |

All accepted values of one answer resolve to the same answer id, so 番茄 and 西紅柿 count as one answer and the second
one is judged `DUPLICATE`.

The `variants` in the AI drafts were generated at authoring time with OpenCC 1.1.9 (`t2s` and `tw2sp`) and still need
human review. OpenCC is not a repository dependency; nothing at runtime uses it.

## Validation rules (`validateCategory`)

Errors block import:

- answer ids must carry the category prefix and be unique;
- no normalised value may map to two different answers (alias collision);
- every value must pass the matcher's input rules (≤64 scalars, no control or invisible characters);
- a confusable or banned value must not also be an accepted value, and not be both confusable and banned;
- publication gate: `APPROVED` needs `reviewer` and `reviewedAt`; non-`HUMAN` content cannot be `APPROVED`; `AI_DRAFT`
  content cannot carry a reviewer; test, placeholder or `TBD`/synthetic-licensed content cannot be published or
  enabled; a published category needs `APPROVED` review and enough capacity; `enabled` requires `PUBLISHED`.

Warnings: capacity below the policy, volatile sets, and every AI draft (needs human review).

## Capacity policy

`capacity-policy.json` (proposal):

```json
{
  "roomMaxPlayers": 12,
  "minTurnsPerPlayer": 3,
  "openSetMinimumByDifficulty": { "EASY": 100, "NORMAL": 60, "HARD": 40 }
}
```

- **Open set**: required answers = max(roomMaxPlayers × minTurnsPerPlayer, minimum for the difficulty). Below that the
  category is `INSUFFICIENT` and must stay draft/disabled.
- **Closed set**: the list must be complete (`answers.length === expectedTotal`). Supported room size is
  min(roomMaxPlayers, floor(total / minTurnsPerPlayer)). Below 12 it is `CAPACITY_LIMITED`, e.g. 台灣縣市 (22 answers)
  supports at most 7 players. The room UI should hide such categories for larger rooms.

## Judging (`judgeCategory` in `@ka/game-engine`)

The judge is deterministic: normalised exact match only, with no fuzzy matching and no live AI. It lives in
`packages/game-engine/src/category-bank.ts`, and `tools/question-bank` re-exports it, so authoring checks and the
server use the same rule. Results:

| Result                             | Meaning                                                          |
| ---------------------------------- | ---------------------------------------------------------------- |
| `VALID`                            | Valid member not yet used in this game; returns the answer id.   |
| `DUPLICATE`                        | Valid member already used (any synonym of it).                   |
| `INVALID` / `CONFUSABLE`           | Listed confusable; the server may show the reason to the player. |
| `INVALID` / `BANNED`               | Listed banned value; never echo it to other players.             |
| `INVALID` / `NOT_IN_CATEGORY`      | Not in the bank.                                                 |
| `INVALID` / `EMPTY` or `MALFORMED` | Input was empty or failed the matcher's input rules.             |

Turn and timer consequences of each result belong to the game engine, not to this bank.

## Import bundle

`run categories --bundle out.json` writes:

```text
{ schemaVersion: 1, generatedAt, policy, bankHash, items: [{ id, version, contentHash, capacity, category }] }
```

`contentHash` is a stable SHA-256 of the category JSON, so a loader can skip unchanged versions and detect edits
that forgot to bump `version`.

## Server-side rules (for the integration owner)

- Pin `{ categoryId, version }` when a game starts; later edits never affect a running game.
- Keep the full bank, unused answers, aliases, confusables and banned lists on the server. Clients only receive the
  category name, boundary text, the answers already accepted in the game, and the judge result.
- Only `PUBLISHED` + `enabled` + capacity-sufficient categories are selectable.
