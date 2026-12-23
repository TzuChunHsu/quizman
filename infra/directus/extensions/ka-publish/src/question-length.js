// How long a question may be (ADR 0043). A classic question gives 20 seconds and a ranked one 15, and the match screen
// has no scrolling: a longer question is read by nobody and shrinks everybody's type. Characters count as code points,
// punctuation included. tools/question-bank/src/validate.ts warns with the same numbers while a bank is written; a
// test compares the two.
export const QUESTION_LENGTH = { prompt: 70, option: 20, total: 120 };

const size = (text) => [...String(text ?? '')].length;

/** May this way of answering be played? Typed answers have only the prompt to read. */
export function readable(prompt, options = []) {
  const sizes = options.map(size);
  const all = size(prompt) + sizes.reduce((a, b) => a + b, 0);
  return (
    size(prompt) <= QUESTION_LENGTH.prompt &&
    sizes.every((n) => n <= QUESTION_LENGTH.option) &&
    all <= QUESTION_LENGTH.total
  );
}

export const LENGTH_TEXT = `題目 ${QUESTION_LENGTH.prompt} 字、每個選項 ${QUESTION_LENGTH.option} 字、合計 ${QUESTION_LENGTH.total} 字`;
