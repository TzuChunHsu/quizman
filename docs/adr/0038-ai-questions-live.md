# ADR 0038: AI questions go live without human review (development and closed testing)

Status: accepted (Owner 2026-12-19). Owner decision: "現階段是遊戲匯入初期 我想讓AI能直接上架 不然我沒辦法搞定這麼多題目"
(this is the early import stage; AI should be able to put questions live directly, because one person cannot review
this many questions).

## Context

The Owner is building a first bank of about 10,000 general questions with AI agents (點點/Dots, Muse) that import CSV
sheets through `ka_question_imports`. Until now every imported row was an `AI_DRAFT` draft: the CMS refused to approve a
non-HUMAN question (KI-QB-01), the importing roles can only create drafts, and the API refused an `AI_DRAFT` question in
any staging or production release. QuizMan has a single operator, so a human review of every question is not possible
at this stage.

## Decision

1. New high-risk switch `flags.aiQuestionsLive` (default **off**; group `flags`, approvers Owner and Security).
2. **On:** when an import finishes, the CMS approves its `AI_DRAFT` text questions as the system (reviewer
   `AI 自動上架`, verified at the import time). The importing roles still cannot approve anything themselves. The next
   release the Owner publishes carries them; publishing a release remains the Owner's action.
3. The API accepts an `AI_DRAFT` question in a release whose own config has the switch on, and reports the count as a
   warning. It still refuses an AI question that is ranked-eligible, so ranked play and official leaderboards never
   draw AI questions. `PLACEHOLDER` is never accepted.
4. **Off:** the CMS leaves every AI question out of the releases it builds, and the API refuses a release that still
   contains one. Turning the switch off and publishing once takes all AI questions out of play; their CMS rows stay
   approved, so turning it on again brings them back.
5. Image questions stay drafts either way: picture rights need a person.
6. An editor can still approve an `AI_DRAFT` question by hand while the switch is on (the CMS origin rule allows it);
   the review-date and reviewer rule still applies.

## Consequences

- Players can see factual errors in AI questions. Mitigations: AI questions are never ranked, players can report a
  question, and the switch removes all of them with one publish.
- `docs/QUESTION_IMPORT_SPEC.md` rule "never pad the bank with unreviewed rows" is suspended while the switch is on.
- Before public launch the Owner decides whether the switch stays on; turning it off is the safe default.

## Tests

`services/api/test/unit.test.ts` (question origin gate), `infra/directus/extensions/ka-publish/src/manifest.test.js`
(approval rule and release filter), `packages/shared/src/config/config.test.ts` (default off).
