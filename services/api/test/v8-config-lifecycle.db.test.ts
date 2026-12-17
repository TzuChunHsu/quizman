/**
 * V8 §8: a back-office setting goes draft → validated → published as a versioned release → active for players, and a
 * rollback brings the previous version back, with an audit record of each switch. The CMS keeps the draft in ka_config
 * and sends it inside the signed publish; these tests drive the same API routes the CMS calls, in a throwaway database.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearConfigCache } from '../src/services/config-provider';
import { syntheticPublishBody } from '../src/dev/synthetic';
import { credit } from '../src/services/wallet';
import { newId } from '../src/lib/ids';
import { call, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const rename = (price: number) => ({
  flags: { paidRename: true },
  user: {
    freeNicknameChanges: 0,
    nicknameChangePrice: price,
    nicknameChangeCurrency: 'coins',
    nicknameChangeCooldownMs: 0,
  },
});
async function publishVia(
  releaseId: string,
  seq: number,
  config: Record<string, unknown>,
  expectedActive: string | null,
) {
  const b = await syntheticPublishBody({ releaseId, seq, config } as never, { expectedActive });
  const r = await signedCall(h, 'POST', '/internal/releases/publish', b, SECRETS.publishSigning);
  clearConfigCache();
  return r;
}
const activate = async (releaseId: string, expectedActive: string, reason: string) => {
  const r = await signedCall(
    h,
    'POST',
    '/internal/releases/activate',
    { releaseId, expectedActive, reason, actor: 'owner' },
    SECRETS.publishSigning,
  );
  clearConfigCache();
  return r;
};

let tok: string;
beforeAll(async () => {
  h = await setup('v8_config_lifecycle', { start: Date.now() });
});
async function player() {
  const id = uid();
  tok = await token(h, id, { expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  await h.api.begin((tx) =>
    credit(tx, id, 'coins', 1_000, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
  );
}
afterAll(async () => h?.close());

const observed = async () => {
  const cfg = await call(h, 'GET', '/v1/config', { token: tok });
  const quote = await call(h, 'GET', '/v1/me/nickname/quote', { token: tok });
  return { releaseId: cfg.body.data.releaseId, price: quote.body.data.price };
};

describe('settings lifecycle', () => {
  it('publishes a version, reaches the game, rolls back, and audits each switch', async () => {
    expect((await publishVia('r-cfg-1', 1, rename(11), null)).status).toBe(201);
    await player();
    expect(await observed()).toEqual({ releaseId: 'r-cfg-1', price: 11 });

    // a new version changes the rule for players without a code change or a deploy
    expect((await publishVia('r-cfg-2', 2, rename(25), 'r-cfg-1')).status).toBe(201);
    expect(await observed()).toEqual({ releaseId: 'r-cfg-2', price: 25 });

    // a value outside the schema is refused at publish, and the active version stays
    const bad = await publishVia('r-cfg-3', 3, rename(-5), 'r-cfg-2');
    expect(bad.body.error?.code).toBe('VALIDATION_FAILED');
    expect(await observed()).toEqual({ releaseId: 'r-cfg-2', price: 25 });

    // an unknown key is refused too (strict schema), never silently ignored
    const unknown = await publishVia('r-cfg-3', 3, { user: { notASetting: 1 } }, 'r-cfg-2');
    expect(unknown.body.error?.code).toBe('VALIDATION_FAILED');

    // rollback is a compare-and-set to an earlier verified version
    expect((await activate('r-cfg-1', 'r-cfg-1', 'stale pointer')).body.error?.code).toBe('CONFLICT');
    expect((await activate('r-cfg-1', 'r-cfg-2', 'price too high, roll back')).status).toBe(200);
    expect(await observed()).toEqual({ releaseId: 'r-cfg-1', price: 11 });

    const list = await signedCall(h, 'GET', '/internal/releases', undefined, SECRETS.publishSigning);
    expect(list.body.data.active).toBe('r-cfg-1');
    expect(list.body.data.releases.map((r: { release_id: string }) => r.release_id)).toEqual(
      expect.arrayContaining(['r-cfg-1', 'r-cfg-2']),
    );

    const history = await h.admin<{ from_release: string | null; to_release: string; reason: string }[]>`
      SELECT from_release, to_release, reason FROM content.active_release_history ORDER BY id`;
    expect(history.map((x) => [x.from_release, x.to_release])).toEqual([
      [null, 'r-cfg-1'],
      ['r-cfg-1', 'r-cfg-2'],
      ['r-cfg-2', 'r-cfg-1'],
    ]);
    const audit = await h.admin<{ target: string }[]>`
      SELECT target FROM ops.audit_log WHERE action = 'release.activate' ORDER BY id`;
    expect(audit.map((a) => a.target)).toEqual(['r-cfg-1', 'r-cfg-2', 'r-cfg-1']);
    // the audit trail is append-only
    await expect(h.admin`UPDATE ops.audit_log SET target = 'x' WHERE action = 'release.activate'`).rejects.toThrow();
  });
});
