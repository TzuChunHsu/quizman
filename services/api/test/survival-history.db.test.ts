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

  const play = (players: [string, number, number, boolean?][], matchId = uid()) =>
    signedCall(
      h,
      'POST',
      '/internal/survival/history',
      {
        matchId,
        endedAtMs: h.clock.now(),
        players: players.map(([userId, rank, accepted, abandoned = false]) => ({
          userId,
          rank,
          accepted,
          won: rank === 1,
          abandoned,
        })),
      },
      SECRETS.serviceSigning,
    ).then((r) => {
      expect(r.body.data).toEqual({ status: 'RECORDED' });
      return matchId;
    });
  async function people(n: number, guest = false) {
    const ids = Array.from({ length: n }, () => uid());
    const tokens = await Promise.all(ids.map((u) => token(h, u, { guest })));
    for (const bearer of tokens) await call(h, 'GET', '/v1/me', { token: bearer });
    return { ids, tokens };
  }
  const coins = async (bearer: string) => (await call(h, 'GET', '/v1/me', { token: bearer })).body.data.wallet.coins;
  const receipt = async (bearer: string, matchId: string) =>
    (await call(h, 'GET', `/v1/me/matches/${matchId}/rewards`, { token: bearer })).body.data.receipt;
  const plays = async (userId: string) =>
    (
      await h.admin<{ n: number }[]>`
        SELECT coalesce(sum(value), 0)::int AS n FROM economy.daily_counters WHERE user_id = ${userId} AND counter = 'plays'`
    )[0]!.n;

  it('pays like a friend room, once, with a receipt for each player and a play toward the daily chest', async () => {
    const { ids, tokens } = await people(3);
    const [a, b, c] = ids as [string, string, string];
    const matchId = await play([
      [a, 1, 4],
      [b, 2, 3],
      [c, 3, 1],
    ]);
    await play(
      [
        [a, 1, 4],
        [b, 2, 3],
        [c, 3, 1],
      ],
      matchId,
    );
    expect(await Promise.all(tokens.map(coins))).toEqual([20, 5, 5]);
    expect(await receipt(tokens[0]!, matchId)).toEqual({ coins: 20, xp: 10 });
    expect(await receipt(tokens[1]!, matchId)).toEqual({ coins: 5, xp: 10 });
    expect(await Promise.all(ids.map(plays))).toEqual([1, 1, 1]);
    const outsider = (await people(1)).tokens[0]!;
    expect(await receipt(outsider, matchId)).toBeNull();
  });

  it('pays the same two people twice a day and shares the daily limit with friend rooms', async () => {
    const { ids, tokens } = await people(2);
    const [a, b] = ids as [string, string];
    const game = () =>
      play([
        [a, 1, 4],
        [b, 2, 3],
      ]);
    await game();
    await game();
    const third = await game();
    expect(await coins(tokens[0]!)).toBe(40);
    expect(await receipt(tokens[0]!, third)).toEqual({ coins: 0, xp: 0 });
    const others = (await people(2)).ids;
    for (const o of others)
      await play([
        [a, 1, 4],
        [o, 2, 3],
      ]);
    expect(await coins(tokens[0]!)).toBe(60);
  });

  it('pays nobody when no other player answered, left early or is registered, and a shared first gets no bonus', async () => {
    const { ids, tokens } = await people(2);
    const [a, b] = ids as [string, string];
    await play([
      [a, 1, 4],
      [b, 2, 0],
    ]);
    await play([
      [a, 1, 4],
      [b, 2, 3, true],
    ]);
    const guest = await people(1, true);
    await play([
      [a, 1, 4],
      [guest.ids[0]!, 2, 3],
    ]);
    expect(await Promise.all(tokens.map(coins))).toEqual([0, 0]);
    expect(await plays(a)).toBe(0);
    await play([
      [a, 1, 4],
      [b, 1, 3],
    ]);
    expect(await Promise.all(tokens.map(coins))).toEqual([5, 5]);
  });
});
