# ADR 0037: 極限攻防 image questions, ranked topic pick and voice input

Status: accepted (Owner, 2026-12-18, in the "後台題目欄位顯示修正" request and its four answers). Decision 1 is amended by
[ADR 0041](0041-duel-text-questions.md): text questions may be drawn once `quizDuel.textQuestions` is on.

## Context

極限攻防 (ADR 0036) drew text and image questions from every category, ranked matches had no topic, the picture
was 164 pt high under a large stem, and the keyboard could cover it. Image questions could not be imported in bulk,
and the duplicate check compared stems only, so the second 「這是什麼？」 was refused.

## Decision

1. **Image questions only.** Every duel plan draws `IMAGE` and `IMAGE_TEXT` prompts only
   (`content.release_variants.prompt_type`), and ranked readiness counts the same slice. There is no switch: the
   first version had `config.quizDuel.imageOnly`, retired on 2026-12-19 (Owner: "極限攻防將只有看圖題") and listed in
   `RETIRED_KEYS`, so a stored override is refused instead of ignored.
2. **Ranked topic pick.** `config.quizDuel.rankedTopicPick` (default on; friend rooms keep the host's topics). A
   topic is on the picker when it is visible, offers typed answers and carries the `duel` tag. Before the plan is
   requested the room loads the options (`POST /internal/duel-topics`) and both players pick within
   `topicPickSeconds`; the opponent sees only that a pick was made. The API turns the picks into legs: which
   player's topic opens is drawn, a missing or unknown pick is drawn, and a deciding leg plays a third topic it draws.
   Each leg is planned on its own topic (`topicLegQuestions`, three legs stay within the 120-question plan limit),
   and a later leg never repeats a question or fact family of an earlier one. The engine keeps one pair of streams
   per leg (`legStreams`); a leg whose streams run out ends on the clocks and the next leg starts on its own topic.
   The player whose topic opens starts leg 1. Picks choose a topic only: questions, order, clocks and judging stay
   server-side. No topics published means no contest, not a fallback to the whole pool.
3. **Image-first screen.** The picture takes what is left of the stage after the clocks, one small prompt line and
   the answer row. The stage measures its place on screen and the keyboard's top edge, so the picture shrinks above
   the keyboard instead of disappearing, and the clock board turns compact while the keyboard is up.
4. **Voice input.** `expo-speech-recognition` (MIT, `~58.2.0`) puts the system recogniser's text (Apple Speech on
   iOS, the device's speech service on Android, `zh-TW`) into the answer box. The player still presses 送出, so a
   misheard word never costs a wrong-answer penalty by itself. QuizMan never records, stores or uploads audio. A build
   without the native module (Expo Go, web) shows no button. Needs a new app build.
   Since 2026-12-22 the same button is in 逛三園 and on every typed question. After a player answers by voice the
   microphone opens by itself on their next turn, until they touch the answer box.
5. **Duplicates and bulk import of image questions.** Stems may repeat. Within a topic an image question is refused
   when the same picture (sha256 of its bytes) and answer are already there, when its answer is already pictured
   under another fact family (a second photo of an answer joins that answer's family, so two authors cannot add the
   same fact twice), or when its picture already stands for another answer. The authoring validator applies the same
   rules within one sheet; the CMS import applies them against the CMS. The CMS import takes a CSV
   plus a folder of pictures (`ka_question_imports.image_folder`, access 0020): it hashes each picture, refuses a
   picture missing from the folder, a duplicate in the sheet or one already in the CMS, and creates pending
   `ka_media` rows that the normal media pipeline processes after the commit. Pictures must be public domain,
   Creative Commons (holder and source page named) or the Owner's own photos (`OWN`); generated or drawn pictures are
   not accepted.

6. **Key-word answers (2026-12-19).** A duel answer is right when it names the answer: the normalised input contains
   the canonical answer or one of its aliases (`judgeKeyword`), so the key 台北101 with the alias 101 accepts 台北101,
   101, 101大樓 and a spoken 這是台北101. The longest accepted form found is the match; an approved wrong answer in
   the input that is not part of that match makes it wrong (公雞 with alias 雞 refuses 母雞 and 公雞母雞), and at most
   `config.quizDuel.keywordSlack` (default 8) characters may surround the match, so voice input passes and a list of
   guesses does not. The slack is pinned with the duel rules when the match starts. Other typed modes keep exact
   matching. The authoring validator warns about one-character forms.

## Consequences

- The Owner tags about 20 topics `duel` in the CMS and imports image questions for them before ranked typing works.
  A topic is offered on the picker only once it has `min(20, topicLegQuestions)` servable ranked image fact families;
  a leg whose topic still cannot fill moves to another ready topic. With no ready topic ranked typing is not live and
  a ranked typed match ends as no contest.
- The pick, the image layout and voice input need a new app build. Older builds still play: the server draws a
  topic for a player who does not pick.
- Nothing here is an economy or reward change; every number is in `config.quizDuel` and validated by the API.
