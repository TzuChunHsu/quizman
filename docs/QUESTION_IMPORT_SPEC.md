# Question import specification

For editors and reviewers who prepare questions outside Directus. Covers T02A-03, T02A-09, T02A-V14-02 and
T02A-V15-01. The importer only converts and validates. It never approves, verifies or publishes anything: a
question becomes publishable only after a named reviewer approves it in Directus.

Write new questions by [QUESTION_WRITING_RULES.md](QUESTION_WRITING_RULES.md). An import leaves out a new question that breaks one of the
rules it can check (prompt over 45 characters, foreign words in brackets, a correct option much longer than the others).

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
   permissions; `created_questions` lists them. Image questions (ADR 0037): upload the pictures to one folder in the
   file library first, name each file exactly as its `media_file` cell, and choose that folder in `image_folder`. The
   import hashes every picture and creates a pending `ka_media` row per image question, processed like a hand-made
   upload. It refuses a picture missing from the folder, two image questions with the same picture, answer and
   topics (in the sheet or already in the CMS), unknown topic slugs and a text prompt that already exists, and it drops
   `verified_at` and `reviewer`. A fact family name maps to the same id on every import. A reviewer fact-checks each
   row, fills in `verified_at` and `reviewer` (the CMS refuses approval without both), and approves it. High-risk
   changes need a second person.
   A whole bank (ADR 0039): only the Owner may choose a CSV file in `csv_file`. It is checked in parts of 400 rows and
   approved as it goes in; the readable choice questions (question up to 70 characters, options up to 16) may be ranked, `retire_existing` takes the questions that were live off sale without deleting them, and
   `launch_catalog` approves every finished shop item, store product, achievement and mission and turns on their
   features. Pictures that are still being rendered are put on their items when they are done, without a second tick.
   Importing the same file again adds nothing.
   Length standard (ADR 0043): prompt up to 70 characters, each option up to 20, prompt and options together up to 120.
   A longer version is imported but never published; the import report and the release preview give the number.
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

| Column                                                             | Rule                                                                                                                                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`                                                              | Author-side stable id, 1–64 chars, unique in the file                                                                                                          |
| `fact_family`                                                      | Groups questions about the same fact; a match never shows two questions of one family                                                                          |
| `category`                                                         | `life`, `geography`, `science`, `history_culture`, `entertainment`, `sports`, `technology`                                                                     |
| `topics`                                                           | Topic slugs, `\|`-separated                                                                                                                                    |
| `difficulty`                                                       | `EASY`, `NORMAL`, `HARD`                                                                                                                                       |
| `prompt_type`                                                      | `TEXT` (default), `IMAGE`, `IMAGE_TEXT`. Image types need all `media_*` cells; `TEXT` must have none                                                           |
| `prompt`                                                           | 4–300 chars. Must not contain the text answer                                                                                                                  |
| `media_file`, `media_alt`                                          | `.webp/.png/.jpg` path; alt text 1–200 chars and must not contain the answer or an alias. In a whole-bank file: `drive/<Google Drive file id>.webp` (ADR 0046) |
| `media_license`, `media_holder`, `media_source_url`                | `PD`, `CC0-1.0`, `CC-BY-*`, `CC-BY-SA-*` (holder and `https://` source page required) or `OWN` (your own photo). Nothing else, no generated pictures           |
| `explanation`                                                      | 1–600 chars, shown only after the answer is judged                                                                                                             |
| `source_text`, `source_url`                                        | Where the fact was checked; URL must be `https://`                                                                                                             |
| `license`                                                          | Text licence of the question                                                                                                                                   |
| `volatile`                                                         | `true` for facts that change (records, office holders): verification expires after 30 days instead of 365                                                      |
| `verified_at`, `reviewer`                                          | Leave empty in drafts. Filled by the reviewer in Directus                                                                                                      |
| `origin`                                                           | `HUMAN` (default), `AI_DRAFT`, `PLACEHOLDER` (see below)                                                                                                       |
| `locale`                                                           | Default `zh-TW`                                                                                                                                                |
| `mc_option_1` … `mc_option_4`, `mc_correct`                        | Multiple choice: exactly 4 distinct options, `mc_correct` is 1–4                                                                                               |
| `text_canonical`, `text_aliases`, `text_negatives`, `text_profile` | Typed answer: canonical answer, accepted aliases, near misses that must be rejected, matcher profile (default `default-v1`)                                    |
| `ranked_eligible`                                                  | `true` only for verified `HUMAN` questions; multiple choice only                                                                                               |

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
- Duplicate keys, exact and near-duplicate prompts (character-bigram Jaccard), shared fact families. Image prompts
  may share their words (「這是什麼？」): they are duplicates only with the same picture, answer and topics.
- Verification age: unverified rows are a warning ("UNVERIFIED") until a reviewer signs them; stale verification
  is a warning.
- Balance report per category × difficulty × answer mode, and the prompt-type mix (TEXT / IMAGE / IMAGE_TEXT).

## Origin rules

| Origin        | Meaning                                    | Rules                                                                                                                        |
| ------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `HUMAN`       | Written by an editor from a checked source | Can be verified and, once verified, ranked-eligible                                                                          |
| `AI_DRAFT`    | Suggested by a tool, not yet fact-checked  | Never ranked-eligible (validator error); a human must rewrite and verify it before approval                                  |
| `PLACEHOLDER` | Layout or test text with no checked fact   | Can never be marked verified or ranked-eligible; must keep a placeholder marker (below); never published outside development |

**AI questions live (ADR 0038, Owner 2026-12-19).** While `flags.aiQuestionsLive` is on, the CMS approves the
`AI_DRAFT` text questions of each finished import itself (reviewer `AI 自動上架`), and the API accepts them in a
release whose config has the switch on. A sheet never marks them ranked-eligible: typed ones enter ranked
極限攻防 through their topic's `duel` tag (ADR 0041), multiple choice through `flags.aiQuestionsRanked` (ADR 0039).
Image questions stay drafts until someone approves the picture's rights. With the switch
off, the CMS leaves AI questions out of every release and the API refuses them, so one publish removes them from play.
The paragraph below applies while the switch is off.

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
The browser CSV import (Flow, step 4) is the loader that creates CMS drafts.

## Research AI draft identity (CMS access 0015)

A research tool (for example an AI agent that looks up facts) may submit question drafts through its own Directus
identity. It never writes questions that players can see.

**What the identity can do.** The role `ResearchAI` has one policy, `QuizMan 研究 AI 草稿`, and no basic policy:

- create a `ka_question_imports` row (`title`, `csv`) and read its own import rows and reports;
- through that import, create `ka_questions`, `ka_prompts`, `ka_variants` and `ka_options` rows, each as
  `status = draft`, `origin = AI_DRAFT`, `TEXT` prompt, `ranked_eligible = false` (validation plus presets, enforced by
  Directus or, on the Core licence, by the hook guard `src/guard.js`);
- nothing else: no Data Studio sign-in (`app_access` false), no read of existing questions, options or answers, no
  update or delete anywhere, no `reviewer` or `verified_at`, no config, releases, approvals, admin requests, players
  or analytics.

A CSV row that says `origin = HUMAN` fails the whole import. The API never accepts an `AI_DRAFT` question as
ranked-eligible, and the CMS refuses to approve a non-HUMAN question, so an AI draft reaches players only after an
editor rewrites it, checks the source, changes the origin to `HUMAN`, and a reviewer approves it (Origin rules).

**Setup (Owner, by hand in Directus; nothing is created by the hook or stored in the repository):**

1. Users → create a user, role `ResearchAI`, a description naming the tool. No password is needed.
2. Generate a static token for that user and give it only to the tool's secret store.
3. Seats: Directus Core counts users toward its seat limit. Check the seat count before adding the user; a licence key
   is already a production requirement (`DIRECTUS_LICENSE_KEY`).
4. To stop the tool, suspend the user or clear its token. Drafts it created stay drafts.

**How the tool submits:** `POST /items/ka_question_imports` with `{"title": "...", "csv": "<header + rows>"}` and the
static token as `Authorization: Bearer`. It then reads `GET /items/ka_question_imports/<id>` for `status`, `report` and
`created_questions`. Use `origin` `AI_DRAFT` in every row and fill `source_text` and `source_url` with where the fact
was found, so the reviewer can check it.

Tests: `access.test.js` (the identity is API-only and has exactly six create/read permissions) and `guard.test.js`
(HUMAN origin, a non-draft status, `reviewer`, `verified_at`, ranked eligibility and image prompts are refused; no
update, delete or read of questions, options or config).

## Editing a question in the CMS (2026-12-18)

Open the question in 題庫 → 題目. One page shows the prompt (題幹), each answer variant with its answer preview, and,
inside a variant, the four choice options with the correct one marked (or the text answer and aliases). The list shows
`prompt_preview`, so a prompt can be found with the list search. `prompt_preview` and `answer_preview` are written by
the hook after every save (and once on start for older rows); they are read-only.

- **draft / in_review:** edit on the page and save. A new answer variant without a prompt is attached to the
  question's first prompt.
- **Send to review or approve:** saved as its own step. The hook refuses it while the question has no prompt, no
  variant, a choice variant without exactly four options `a`–`d` with exactly one correct, blank or repeated options,
  or a text variant without a canonical answer. A save that changes prompts or variants and the status together is
  refused (save the content first). A new question cannot be created straight as in_review or approved.
- **approved / retired:** the prompt, variants, options and the content fields (`fact_family_id`, `category`,
  `locale`, `region`, `explanation`, `source_text`, `source_url`, `license`, `version`) are locked for every
  signed-in account, administrators included. Review fields, validity dates, topics and status stay editable. To
  change the content, create a row in 題庫 → 題目改版 (`ka_question_revisions`, Owner access 0018): the question goes
  back to draft with the next version and an empty `verified_at` / `reviewer`, is edited, reviewed and approved
  again, and reaches players with the next published release. The active release keeps serving the old version
  until then (the version id is derived from the content, ADR 0017).
- **Delete a draft:** its prompts, variants and options are deleted with it (foreign keys `ON DELETE CASCADE`).

Table setup adds the foreign keys `ka_prompts.question`, `ka_variants.question`, `ka_variants.prompt`,
`ka_options.variant` (CASCADE) and `ka_prompts.media` (SET NULL). Directus 12.7 always adds a database foreign key
with a relation, so before it adds them the hook deletes child rows whose question, prompt or variant no longer exists
and clears prompt media links to a missing `ka_media` row (logged as a warning with the counts). The relations
1c9d1d8 created with NO ACTION are moved to CASCADE.

Tests: `question-editor.test.js`, `setup.test.js`, and `infra/directus/scripts/e2e-question-editor.mjs` on a real
Directus 12.7 (CI).
