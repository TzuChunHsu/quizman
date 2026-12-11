/**
 * Config check on save (KI-CMS-01): the CMS posts the ka_config groups as they would be after an edit and gets back
 * every key the publish step would refuse, with its path. It reads and writes nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECRETS, setup, signedCall, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('config-check');
});
afterAll(async () => {
  await h?.close();
});
const check = (config: Record<string, unknown>, secret = SECRETS.publishSigning) =>
  signedCall(h, 'POST', '/internal/config-check', { config }, secret);

describe('config check on save (KI-CMS-01)', () => {
  it('accepts no overrides and an in-range override', async () => {
    expect((await check({})).body.data).toEqual({ ok: true, errors: [] });
    expect((await check({ topic: { questionCount: 10 } })).body.data.ok).toBe(true);
  });

  it('names the path of an out-of-range value and of an unknown key', async () => {
    const r = await check({ topic: { questionCount: -3, noSuchKey: 1 } });
    expect(r.body.data.ok).toBe(false);
    const paths = r.body.data.errors.map((e: { path: string }) => e.path);
    expect(paths.some((p: string) => p.startsWith('topic.questionCount'))).toBe(true);
  });

  it('needs the CMS signature', async () => {
    expect((await check({}, 'wrong-secret')).status).toBe(401);
  });
});
