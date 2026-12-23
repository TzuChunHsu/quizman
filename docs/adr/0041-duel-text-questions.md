# ADR 0041: 極限攻防 may draw text questions

Status: accepted (Owner, 2026-12-22: ranked typing play, image only so far, must support text questions and show them
well). Amends decision 1 of [ADR 0037](0037-duel-image-topics-voice.md).

## Context

ADR 0037 limited every duel plan to image prompts with no switch. The Owner is adding text topics (fill in the blank,
name the author, name the film) next to the image topics and wants both in the same ranked mode. The duel screen drew
a question without a picture as one small line under an empty card.

## Decision

1. **`config.quizDuel.textQuestions`** (default off). On: plans, the ranked topic picker and ranked readiness count
   `TEXT` prompts next to `IMAGE` and `IMAGE_TEXT`. Off: unchanged. One helper, `duelPromptTypes`, decides for all
   three, so the picker never offers a topic the plan cannot fill. The retired `quizDuel.imageOnly` stays refused.
2. **Eligibility does not change.** Typed ranked questions still need origin `HUMAN`, a reviewer and
   `ranked_eligible`; ADR 0039 lets AI questions into multiple-choice ranked only.
3. **Text layout.** A question without a picture is drawn as large as its card allows (up to 36 pt), wraps at commas or into lines
   of similar length and shows its blank (＿＿) in gold. The duel, multiple-choice and typed screens share it.

## Consequences

- The switch does nothing until a topic tagged `duel` has 20 eligible typed fact families.
- Key-word judging applies to text questions too, so a one-character answer accepts any short reply that contains it.
  The authoring validator already warns about one-character forms.
- The layout needs a new app build. Older builds can play text questions, in small letters.
- No migration. Turning the switch off and publishing restores image-only play for new matches.
