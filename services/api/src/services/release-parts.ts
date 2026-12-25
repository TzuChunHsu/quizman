/**
 * Questions of a large release, sent before the release itself (ADR 0046). The CMS posts them in parts of a few
 * hundred; each part is checked, stored under the SHA-256 of its text in the private media bucket, and named again in
 * the validate or publish call. Nothing reaches players from here: a part is only read by those two calls, the
 * release hash covers its content, and a published release removes its parts.
 */
import { ApiError, sha256 } from '@ka/shared';
import type { MediaStore } from '../deps';
import { QuestionPartZ, type LoadQuestions, type Manifest } from './releases';

/** The media route refuses this prefix: a part holds answers. */
export const PARTS_PREFIX = 'release-parts/';
const keyOf = (hash: string) => `${PARTS_PREFIX}${hash}.json`;

const usable = (store: MediaStore | null | undefined) => {
  if (!store?.putIfAbsent && !store?.put) throw new ApiError('MEDIA_UNAVAILABLE', 'media storage is not configured');
  return store;
};

export async function storeQuestionPart(store: MediaStore | null | undefined, questions: unknown) {
  const parsed = QuestionPartZ.safeParse(questions);
  if (!parsed.success)
    throw new ApiError('VALIDATION_FAILED', 'manifest schema invalid', {
      issues: parsed.error.issues.slice(0, 20).map((i) => `questions.${i.path.join('.')}: ${i.message}`),
    });
  const text = JSON.stringify(parsed.data);
  const part = await sha256(text);
  const to = usable(store);
  const bytes = new TextEncoder().encode(text);
  // the name is the content, so a part that is already there is the same part
  if (to.putIfAbsent) await to.putIfAbsent(keyOf(part), bytes, 'application/json');
  else await to.put!(keyOf(part), bytes, 'application/json');
  return { part, questions: parsed.data.length };
}

/** Reads the named parts in order, one at a time; each is checked against its own hash. */
export function partQuestions(store: MediaStore | null | undefined, parts: readonly string[]): LoadQuestions {
  const from = usable(store);
  return async function* () {
    for (const part of parts) {
      const object = await from.get(keyOf(part));
      if (!object) throw new ApiError('NOT_FOUND', 'a part of the questions is missing; send the release again');
      const text = await new Response(object.body as BodyInit).text();
      if ((await sha256(text)) !== part) throw new ApiError('VALIDATION_FAILED', 'a part of the questions is damaged');
      yield JSON.parse(text) as Manifest['questions'];
    }
  };
}

/** After a release is in the database its parts have no use. A part that stays behind only costs storage. */
export async function dropParts(store: MediaStore | null | undefined, parts: readonly string[]) {
  for (const part of parts) await store?.delete?.(keyOf(part));
}
