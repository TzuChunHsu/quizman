import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pruneEphemeral } from '../src/jobs/tasks';
import { call, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

describe('Category Survival history', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup('survival_history');
    await publishSynthetic(h, { releaseId: 'survival-history-fixture', seq: 1 });
  });
  afterAll(async () => h?.close());

  it('is idempotent, scoped to the requesting player, and expires after seven days', async () => {
    const a = uid(),
      b = uid(),
      outsider = uid();
    const tokens = await Promise.all([a, b, outsider].map((u) => token(h, u)));
    for (const bearer of tokens) expect((await call(h, 'GET', '/v1/me', { token: bearer })).status).toBe(200);
    const matchId = uid();
    const payload = {
      matchId,
      endedAtMs: h.clock.now(),
      players: [
        { userId: a, rank: 1, accepted: 4, won: true, abandoned: false },
        { userId: b, rank: 2, accepted: 3, won: false, abandoned: false },
      ],
    };
    const route = '/internal/survival/history';
    expect((await call(h, 'POST', route, { token: tokens[0], body: payload })).status).toBe(401);
    for (let i = 0; i < 2; i++) {
      const result = await signedCall(h, 'POST', route, payload, SECRETS.serviceSigning);
      expect(result.body.data).toEqual({ status: 'RECORDED' });
    }
    const history = (bearer: string) =>
      call(h, 'GET', '/v1/me/history?type=MATCH&mode=CATEGORY_SURVIVAL', { token: bearer });
    const first = await history(tokens[0]!);
    expect(first.body.data.matches).toHaveLength(1);
    expect(first.body.data.matches[0]).toMatchObject({ match_id: matchId, rank: 1, correct: 4, outcome: 'WIN' });
    expect(JSON.stringify(first.body)).not.toContain(b);
    expect((await history(tokens[1]!)).body.data.matches[0]).toMatchObject({ rank: 2, correct: 3 });
    expect((await history(tokens[2]!)).body.data.matches).toEqual([]);
    await h.admin`UPDATE game.cs_match_history SET ended_at = ${new Date(h.clock.now() - 8 * 86_400_000)}`;
    expect((await history(tokens[0]!)).body.data.matches).toEqual([]);
    expect((await pruneEphemeral(h.api, h.clock.now())).survivalHistory).toBe(2);
  });
});
