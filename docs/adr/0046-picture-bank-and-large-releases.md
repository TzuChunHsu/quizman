# ADR 0046: picture questions in a whole-bank import, and releases sent in parts

Status: accepted (Owner 2026-12-25). Owner decision: "競技圖片題庫 … 幫我整理題庫並匯入" (organise the ranked picture bank and import it): 42 picture topics in a shared Google Drive folder, plus 45 typed topics.

## Context

- The bank has about 7,650 pictures (1 GB). The CMS could only import pictures from a folder someone had uploaded by hand, 500 rows at a time.
- With it the bank grows from 10,000 to about 24,400 questions. A release is one request, and the API Worker has 128 MB: 10,000 questions already needed about 70 MB of heap (ADR 0039).
- A third of the pictures are CC BY or CC BY-SA, which ask for the author, the licence and a link.

## Decision

1. In a whole-bank file (`csv_file`, Owner only) a picture is named `drive/<file id>.webp`. The CMS downloads it from `drive.usercontent.google.com` (the host is fixed; the sheet gives only the id), checks that it is a WebP of at most 1 MB, and stores it through `/internal/media`. Before that it is made smaller with the image library Directus uses: WebP, at most 960 px on the long side, quality 68 (a phone shows a question picture about 1,080 px wide at most). On sample photos that is about 40% of the original size. No copy stays in the CMS file library.
2. The Owner's import approves the questions and their pictures, as it does for text questions. The licence must be on the accepted list, with author and source page.
3. A picture that is missing or unusable leaves out its own question and is listed in the report. A download that Google holds back stops the import; importing the same file again continues. A picture question is recognised by its fact family and topic.
4. One row per picture: the game stores a picture once. A picture already in the CMS is used again, unless its description contains the new answer.
5. A release with more than 2,000 questions is sent in parts of 500 (`POST /internal/releases/parts`). Each part is checked, stored in the private media bucket under `release-parts/<sha256>.json`, and named by the validate or publish call. The API reads one part at a time. The release hash still covers every question, publishing is still one transaction, the media route refuses the prefix, and a published release removes its parts.
6. `/image-credits` on the API lists author, licence and source of every published CC BY picture. The app links to it from 設定 → 隱私.
7. Alt text may not contain an alias either: the release check already refused that, for the whole release.
8. Putting 25,000 questions together takes longer than a browser waits on the CMS's quarter CPU. So saving 送審中 or an approval answers at once and the work follows; `review_text` and `result_text` say how it went. The approval confirms the reviewed hash, and the publish still compares it with the content it sends. The bank is read with plain SQL, ordered by id.
9. A review runs every check the publish runs, including the version of an edited achievement, and goes back to the draft with the reasons. Editing an achievement in the CMS takes the next version by itself.

## Consequences

- Measured on a quarter CPU with 24,820 questions and real Directus: saving 0.1 s, review ready in 20 s, published in 21 s, 514 MB at most.
- Measured with the real bank (24,420 questions, 7,650 pictures) under a 100 MB heap limit: review 2 s, first publish 11 s with 10 s of CPU.
- The bank hash format changed, so the first release after this writes its membership once more instead of sharing it.
- The Drive folder must stay readable by link until the import is finished, not after it.

## Tests

`services/api/test/release-parts.db.test.ts`, `image-credits.db.test.ts`, `ka-publish/src/release-parts.test.js`, `picture-import.test.js`, `infra/directus/scripts/e2e-bank-import.mjs` (real Directus).
