# Question import specification

For editors and reviewers who prepare questions outside Directus. Covers T02A-03, T02A-09, T02A-V14-02 and
T02A-V15-01. The importer only converts and validates. It never approves, verifies or publishes anything: a
question becomes publishable only after a named reviewer approves it in Directus.

## Flow

1. Write rows in a UTF-8 CSV (one row per fact) using the columns below. Excel "CSV UTF-8" and Google Sheets
   export both work.
2. Run `pnpm qb:import-csv <questions.csv> <drafts.json>`. The command prints one line per problem, each with the
   CSV row it comes from (the header is row 1; blank rows are skipped), and writes the JSON only when no row has an
   error, so a file is imported whole or not at all. Leave out `<drafts.json>` for a dry run that only reports.
   Example: `pnpm qb:import-csv tools/question-bank/samples/sample-questions.csv .local-dev/imported-drafts.json`.
3. Run `pnpm qb:validate <drafts.json>` again in CI or after hand edits.
4. Load the drafts into Directus as **draft** rows. In the browser: open **ka_question_imports**, create an item,
   paste the whole CSV (header row included, at most 500 rows) into `csv` and save. The hook sends the sheet to the
   API (`POST /internal/question-drafts/check`), which runs steps 2–3 there, so no computer setup is needed. If any
   row has an error, nothing is created and `report` lists each problem with its CSV row. Otherwise every row becomes
   a `ka_questions` draft with its prompt, variants and options, created in one transaction with the editor's own
   permissions; `created_questions` lists them. The import refuses image prompts (create those by hand and upload
   the image in `ka_media`), unknown topic slugs and a prompt that already exists in the CMS, and it drops
   `verified_at` and `reviewer`. A fact family name maps to the same id on every import. A reviewer fact-checks each
   row, fills in `verified_at` and `reviewer` (the CMS refuses approval without both), and approves it. High-risk
   changes need a second person.
5. The CMS hook builds a signed manifest from **approved** rows only; the API validates it again before it can
   become the active release.

## Export

`pnpm qb:export-csv <drafts.json> [out.csv]` writes authoring JSON back to a sheet in the column order below, so an
editor can fix rows in Excel or Google Sheets and import them again. Without `out.csv` it prints to stdout. The file
is UTF-8 with a BOM and CRLF line ends (Excel opens Chinese text correctly); cells with commas, quotes or line breaks
are quoted. A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so a
spreadsheet shows it as text and never runs it as a formula (CSV injection). The importer removes that `'` again, but
only in front of one of those characters, so a value that really starts with `'` is kept. A list value that itself
contains `|` cannot be written and stops the export. Tests: `tools/question-bank/src/csv.test.ts`.

## Columns

Required columns: `key`, `fact_family`, `category`, `difficulty`, `prompt`, `explanation`, `source_text`, `license`.
Unknown columns are rejected. Cells that hold several values separate them with `|`.

| Column                                                             | Rule                                                                                                                        |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `key`                                                              | Author-side stable id, 1–64 chars, unique in the file                                                                       |
| `fact_family`                                                      | Groups questions about the same fact; a match never shows two questions of one family                                       |
| `category`                                                         | `life`, `geography`, `science`, `history_culture`, `entertainment`, `sports`, `technology`                                  |
| `topics`                                                           | Topic slugs, `\|`-separated                                                                                                 |
| `difficulty`                                                       | `EASY`, `NORMAL`, `HARD`                                                                                                    |
| `prompt_type`                                                      | `TEXT` (default), `IMAGE`, `IMAGE_TEXT`. Image types need all `media_*` cells; `TEXT` must have none                        |
| `prompt`                                                           | 4–300 chars. Must not contain the text answer                                                                               |
| `media_file`, `media_alt`                                          | `.webp/.png/.jpg` path; alt text 1–200 chars and must not contain the answer                                                |
| `media_license`, `media_holder`, `media_source_url`                | Image rights; source URL must be `https://`                                                                                 |
| `explanation`                                                      | 1–600 chars, shown only after the answer is judged                                                                          |
| `source_text`, `source_url`                                        | Where the fact was checked; URL must be `https://`                                                                          |
| `license`                                                          | Text licence of the question                                                                                                |
| `volatile`                                                         | `true` for facts that change (records, office holders): verification expires after 30 days instead of 365                   |
| `verified_at`, `reviewer`                                          | Leave empty in drafts. Filled by the reviewer in Directus                                                                   |
| `origin`                                                           | `HUMAN` (default), `AI_DRAFT`, `PLACEHOLDER` (see below)                                                                    |
| `locale`                                                           | Default `zh-TW`                                                                                                             |
| `mc_option_1` … `mc_option_4`, `mc_correct`                        | Multiple choice: exactly 4 distinct options, `mc_correct` is 1–4                                                            |
| `text_canonical`, `text_aliases`, `text_negatives`, `text_profile` | Typed answer: canonical answer, accepted aliases, near misses that must be rejected, matcher profile (default `default-v1`) |
| `ranked_eligible`                                                  | `true` only for verified `HUMAN` questions                                                                                  |

A row needs a multiple-choice part, a typed-answer part, or both. When it has both, the correct option should match
the canonical answer or one of its aliases (warning otherwise).

## Checks the validator runs

- Structure and lengths as above; RFC 4180 CSV (quoted fields, doubled quotes, line breaks inside quotes, CRLF/LF,
  BOM).
- Typed-answer collision gate with the same matcher the server uses: an alias that normalises to a negative, or a
  negative equal to the canonical answer, is an error.
- The answer must not appear in the prompt or the image alt text: neither the typed answer nor the correct MC option
  (error).
- MC distractors: a wrong option that the typed-answer key accepts (canonical or alias) is an error, because the same
  fact would be right when typed and wrong when picked; a wrong option that contains the correct option (台北 / 台北縣)
  is a warning, because players can guess from the wording.
- Duplicate keys, exact and near-duplicate prompts (character-bigram Jaccard), shared fact families.
- Verification age: unverified rows are a warning ("UNVERIFIED") until a reviewer signs them; stale verification
  is a warning.
- Balance report per category × difficulty × answer mode, and the prompt-type mix (TEXT / IMAGE / IMAGE_TEXT).

## Origin rules

| Origin        | Meaning                                    | Rules                                                                                                                        |
| ------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `HUMAN`       | Written by an editor from a checked source | Can be verified and, once verified, ranked-eligible                                                                          |
| `AI_DRAFT`    | Suggested by a tool, not yet fact-checked  | Never ranked-eligible (validator error); a human must rewrite and verify it before approval                                  |
| `PLACEHOLDER` | Layout or test text with no checked fact   | Can never be marked verified or ranked-eligible; must keep a placeholder marker (below); never published outside development |

Do not bulk-generate questions to reach a target count. Plan v1.5 needs 2,700–3,600 reviewed question links. If the
reviewed bank is short, the Owner narrows the topics or delays a mode; the count is never padded with unreviewed
rows (T08-07).

## Publication gate

Placeholder and synthetic content is marked so the API can refuse it:

- licence starting with `synthetic`, `placeholder` or `TBD`;
- reviewer starting with `synthetic` or `placeholder`;
- the word `PLACEHOLDER` in the prompt or explanation.

`validateManifest` (`services/api/src/services/releases.ts`) rejects any release that contains such a question when
the pool gate is `enforce`, which is forced in staging and production. In development it only warns, so local
synthetic fixtures keep working. The synthetic generator (`services/api/src/dev/synthetic.ts`) uses licence
`synthetic-test-data` and reviewer `synthetic`, and `seed:dev` refuses to run outside development or against a
non-loopback database. Tests: `services/api/test/unit.test.ts` (placeholder content gate).

Every published question must also carry `verifiedAt` and `reviewer` (manifest schema), so an unreviewed draft
cannot be published even without a marker.

Review age is enforced at serving time: a question marked `volatile` (time-sensitive facts) is served only while its
`verifiedAt` is within `pool.verificationDays.volatile` (default 90 days), every other question within
`pool.verificationDays.stable` (default 365 days). Older questions stay published but are skipped by candidate loading
and pool health until they are re-reviewed (a new `verifiedAt` keeps the version id). Publishing warns about each
question that is already past its limit.

**Origin in the CMS (KI-QB-01, 2026-12-11):** Directus `ka_questions` has an `origin` field (default `HUMAN`). The CMS
refuses to save a non-HUMAN question as `approved`, and the publish hook sends `origin` only when it is not `HUMAN`
(so manifests of HUMAN questions hash as before). The API refuses an `AI_DRAFT` or `PLACEHOLDER` question under
`enforce` and never accepts one as ranked-eligible, even in development. Tests: `manifest.test.js`, `unit.test.ts`.
There is still no loader that creates CMS drafts from the import JSON; rows are entered in the CMS.
