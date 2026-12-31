// Shorter wording for the question prompts over 65 characters, which take a ranked question's whole 15 seconds to read (docs/TASKS.md OWN-1230-11). The file holds, per
// prompt id, the start of the sha256 of the text it replaces and the new text. A prompt is changed only while its text
// is still the one that was rewritten, so an edit made in the CMS always wins and a restart changes nothing. The fact,
// the answer, the options and the review stamp stay; the game serves the new text from the next published release.
import { createHash } from 'node:crypto';
import { promptPreview } from './question-editor.js';

/** The longest prompt the rewrites leave. */
export const REWRITE_MAX = 45;
/** Everything they replace is longer than this, which keeps the start-up query small. Shorter prompts stay as written. */
export const REWRITE_OVER = 65;
const BATCH = 200;

export const textKey = (text) =>
  createHash('sha256')
    .update(String(text ?? ''))
    .digest('hex')
    .slice(0, 12);

/** The prompts to change: known, still holding the old text. */
export function planRewrites(rewrites, prompts) {
  return prompts
    .filter((p) => rewrites[p.id] && rewrites[p.id][0] === textKey(p.text))
    .map((p) => ({ id: p.id, question: p.question, text: rewrites[p.id][1] }));
}

/** old text -> new text, for a bank file that is imported again: it still holds the long wording. */
export function rewriter(rewrites) {
  const byKey = new Map(Object.values(rewrites));
  return (text) => ([...String(text)].length > REWRITE_OVER ? (byKey.get(textKey(text)) ?? text) : text);
}

/** Apply the file; each batch is one transaction, so a CMS that stops halfway goes on from there next time. */
export async function applyRewrites(database, rewrites) {
  const long = await database('ka_prompts')
    .whereRaw('char_length(text) > ?', [REWRITE_OVER])
    .select('id', 'question', 'text');
  const plan = planRewrites(rewrites, long);
  for (let i = 0; i < plan.length; i += BATCH) {
    await database.transaction(async (trx) => {
      const part = plan.slice(i, i + BATCH);
      for (const p of part) await trx('ka_prompts').where({ id: p.id }).update({ text: p.text });
      for (const question of new Set(part.map((p) => p.question))) {
        const prompts = await trx('ka_prompts').where({ question }).orderBy('id').select('id', 'question', 'text');
        await trx('ka_questions')
          .where({ id: question })
          .update({ prompt_preview: promptPreview(prompts), version: trx.raw('coalesce(version, 1) + 1') });
      }
    });
  }
  return plan.length;
}
