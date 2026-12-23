# ADR 0042: 逛三園 categories go live with one tick in the CMS

Status: accepted (Owner, 2026-12-23: "one tick in the CMS puts them all online, directly"). Extends
[ADR 0038](0038-ai-questions-live.md) to 逛三園 and replaces the exporter and private R2 steps as the normal path.

## Context

The Owner imported 118 AI-drafted categories. Getting one into play needed a person to check every answer and mark the
category `HUMAN`, an exporter run on a computer, an upload to a private R2 bucket and a new manifest digest on the API
Worker. The source also held at most 40 current categories, and production never had the bucket.

## Decision

1. **Store.** Published banks live in the game database, `content.category_banks` (migration 0067), one row per category
   version. A stored version is never rewritten; the same version with other content is refused. `current` marks the
   version new rooms start with, and a running room keeps the version it pinned. There is no category limit.
2. **CMS.** 題目匯入 gets 「逛三園主題全部上架」, which publishes the newest saved revision of every category, and
   「逛三園下架主題」, which takes categories out by name. Owner only: the field permissions, the CMS hook and the API
   (an active `OWNER` in `ops.staff`, the CMS signing secret, an audit row) each check it. No content release is needed.
3. **AI drafts** are published without a review of each answer and are recorded as reviewed by 「AI 自動上架」, not by a
   person. They play only while `flags.aiQuestionsLive` is on in the active release. `PLACEHOLDER` and test banks are
   refused.
4. **Private R2 source.** Still used in place of the table when it is configured. Production does not configure it.

## Consequences

- A wrong or missing answer in an AI category is judged as written. Corrections go through a new revision and the same
  tick; a category can be taken down on its own at once.
- The tick puts back a category that was taken down earlier, unless it is named in 「逛三園下架主題」 of the same row.
- The answers are in the game database, readable by the API role only. The picker loads names and counts, never answers.
- Until migration 0067 is applied the mode has no categories, as before; the API does not require it.
