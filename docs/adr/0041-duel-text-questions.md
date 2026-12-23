# ADR 0041: one rule puts a question into ranked 極限攻防

Status: accepted (Owner, 2026-12-22 and 2026-12-23: text questions follow the same path as image questions, without new
switches or extra steps). Amends decision 1 of [ADR 0037](0037-duel-image-topics-voice.md) and decision 4 of
[ADR 0039](0039-owner-bank-import.md).

## Context

A typed question reached ranked 極限攻防 only when it had an image, its origin was changed to `HUMAN`, its variant was
ticked `ranked_eligible` one by one, it was approved, and its topic was tagged `duel`. The Owner is adding thousands of
typed questions written by AI agents, half of them without a picture. Nobody can tick those by hand.

## Decision

1. **The rule.** An approved typed question is ranked when one of its topics carries the `duel` tag. Picture or text,
   AI or human makes no difference. The CMS works it out while it builds a release; nothing is stored on the rows.
2. **Removed:** the image-only filter in plans, topic picker and readiness, the `HUMAN`-only rule for typed ranked
   questions, and the need to tick `ranked_eligible` on typed variants. That field now concerns multiple choice only.
   No configuration key is added.
3. **Kept:** `PLACEHOLDER` questions are never released. `flags.aiQuestionsLive` (ADR 0038) still decides whether AI
   questions are in play at all: on, AI text questions are approved at import; off, a release carries none of them.
   Image questions wait for a person, because picture rights are a person's decision.
4. **Topic picker.** Every ready topic used to be shown on one page that does not scroll. A match now offers eight,
   drawn at random; the deciding leg still draws from all of them.
5. **Text layout.** A question without a picture fills its card (up to 36 pt), wraps at commas or into even lines and
   shows its blank (＿＿) in gold. The duel, multiple-choice and typed screens share it.

## Consequences

- With `flags.aiQuestionsLive` on, a wrong AI fact can decide a ranked match and move ratings. The Owner accepts this
  for development and closed testing. Turning that flag off and publishing removes every AI question.
- To take a topic out of ranked play, remove its `duel` tag and publish.
- Key-word judging applies to text questions too, so a one-character answer accepts any short reply that contains it.
- The text layout needs a new app build. No migration.
