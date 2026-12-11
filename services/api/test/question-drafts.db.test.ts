/**
 * Browser CSV import (KI-QB-01): the CMS posts a pasted sheet over the signed internal API. The API checks it with
 * the authoring validator and returns drafts only; it writes nothing, and an unsigned or wrongly signed call fails.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECRETS, setup, signedCall, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('question-drafts');
});
afterAll(async () => {
  await h?.close();
});

const header =
  'key,fact_family,category,difficulty,prompt,explanation,source_text,source_url,license,mc_option_1,mc_option_2,mc_option_3,mc_option_4,mc_correct';
const row = (k: string, prompt: string) =>
  `${k},ff-${k},science,EASY,${prompt},標準大氣壓下純水在攝氏 0 度結冰。,國中自然課本,https://example.org/w,CC-BY-4.0,0 度${k},10 度${k},-10 度${k},100 度${k},1`;
const path = '/internal/question-drafts/check';

describe('question CSV import check (KI-QB-01)', () => {
  it('returns drafts for a clean sheet and changes nothing in the database', async () => {
    const count = async () =>
      (await h.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM content.question_versions`)[0]!.n;
    const before = await count();
    const csv = [header, row('a', '水在攝氏幾度結冰？'), row('b', '純水的冰點是攝氏幾度？')].join('\r\n');
    const r = await signedCall(h, 'POST', path, { csv }, SECRETS.publishSigning);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ ok: true, rows: 2, errors: 0 });
    expect(r.body.data.questions.map((q: { key: string }) => q.key)).toEqual(['a', 'b']);
    expect(r.body.data.questions[0]).toMatchObject({ verifiedAt: null, reviewer: null, origin: 'HUMAN' });
    expect(await count()).toBe(before);
  });

  it('reports the CSV line of a problem and returns no drafts', async () => {
    const csv = [header, row('a', '水在攝氏幾度結冰？'), row('b', '短')].join('\r\n');
    const r = await signedCall(h, 'POST', path, { csv }, SECRETS.publishSigning);
    expect(r.body.error).toBeNull();
    expect(r.body.data.ok).toBe(false);
    expect(r.body.data.questions).toBeUndefined();
    expect(r.body.data.problems).toContainEqual(expect.objectContaining({ line: 3, key: 'b', level: 'error' }));
  });

  it('needs the CMS signature', async () => {
    const r = await signedCall(h, 'POST', path, { csv: header }, 'wrong-secret');
    expect(r.status).toBe(401);
  });
});
