// A release with a large bank is sent in parts (ADR 0046): the API Worker has 128 MB of memory, and 25,000 questions in
// one request do not fit. The questions go first, PART_QUESTIONS at a time; the API keeps each part under its hash and
// the release itself then names the hashes. The release hash covers the whole manifest either way.
export const PART_QUESTIONS = 500;
/** Up to this many questions travel inside the manifest, as every release did before. */
export const INLINE_QUESTIONS = 2_000;

// a publish asks for a check first: the parts it stored then are named again, not sent twice
const stored = new WeakMap();

export async function sendRelease(manifest, send, { storePart }) {
  if (manifest.questions.length <= INLINE_QUESTIONS) return send({ manifest });
  const parts = stored.get(manifest.questions) ?? [];
  for (let i = parts.length * PART_QUESTIONS; i < manifest.questions.length; i += PART_QUESTIONS) {
    const r = await storePart(manifest.questions.slice(i, i + PART_QUESTIONS));
    if (!r.ok) return r;
    parts.push(r.data.part);
  }
  stored.set(manifest.questions, parts);
  return send({ manifest: { ...manifest, questions: [] }, parts });
}
