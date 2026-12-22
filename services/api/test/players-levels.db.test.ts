/** Public player cards, friend requests to players met in a room, and level rewards the player opens. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, idemKey, publishSynthetic, setup, token, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('players_levels', { start: Date.now() });
  await publishSynthetic(h, { releaseId: 'r-players-1', seq: 1, config: { flags: { friends: true } } });
}, 120_000);
afterAll(async () => h?.close());

async function player(o: { guest?: boolean } = {}) {
  const id = randomUUID();
  const tok = await token(h, id, { ...o, expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { id, tok };
}
type P = Awaited<ReturnType<typeof player>>;
const card = (viewer: P, id: string) => call(h, 'GET', `/v1/players/${id}`, { token: viewer.tok });

describe('public player card', () => {
  it('shows public fields and lets two players become friends without a code', async () => {
    const [a, b] = [await player(), await player()];
    const seen = await card(a, b.id);
    expect(seen.status, JSON.stringify(seen.body.error)).toBe(200);
    expect(seen.body.data).toMatchObject({ userId: b.id, relation: 'NONE', canRequest: true, badges: [] });
    expect(JSON.stringify(seen.body.data)).not.toMatch(/wallet|settings|banned|alias/i);

    const sent = await call(h, 'POST', '/v1/friends/requests', {
      token: a.tok,
      body: { userId: b.id },
      idem: idemKey(),
    });
    expect(sent.body.data.status).toBe('REQUESTED');
    expect((await card(a, b.id)).body.data.relation).toBe('REQUESTED');
    expect((await card(b, a.id)).body.data.relation).toBe('REQUESTED_YOU');
    const back = await call(h, 'POST', '/v1/friends/requests', {
      token: b.tok,
      body: { userId: a.id },
      idem: idemKey(),
    });
    expect(back.body.data.status).toBe('ACCEPTED');
    expect((await card(a, b.id)).body.data.relation).toBe('FRIEND');
  });

  it('hides blocked players both ways, private records and guests’ requests', async () => {
    const [a, b, g] = [await player(), await player(), await player({ guest: true })];
    await call(h, 'PATCH', '/v1/me/settings', { token: b.tok, body: { statsVisibility: 'private' } });
    expect((await card(a, b.id)).body.data.stats).toBeNull();
    expect((await card(b, b.id)).body.data.stats).not.toBeNull();
    expect((await card(a, g.id)).body.data.canRequest).toBe(false);
    expect((await card(g, a.id)).body.data.canRequest).toBe(false);
    await call(h, 'POST', '/v1/blocks', { token: b.tok, body: { userId: a.id } });
    expect((await card(a, b.id)).status).toBe(404);
    expect((await card(b, a.id)).status).toBe(404);
    expect((await card(a, randomUUID())).status).toBe(404);
  });
});

describe('level rewards', () => {
  const setLevel = (p: P, level: number) => h.admin`UPDATE game.profiles SET level = ${level} WHERE user_id = ${p.id}`;
  const claim = (p: P) => call(h, 'POST', '/v1/me/level-rewards/claim', { token: p.tok, idem: idemKey() });
  const wallet = async (p: P) => (await call(h, 'GET', '/v1/me', { token: p.tok })).body.data.wallet;

  it('pays every reached level once: 40 coins, and 200 coins with 10 gems on a fifth level', async () => {
    const p = await player();
    const before = await wallet(p);
    await setLevel(p, 6);
    const track = await call(h, 'GET', '/v1/me/level-rewards', { token: p.tok });
    expect(track.body.data.ready.map((r: { level: number }) => r.level)).toEqual([2, 3, 4, 5, 6]);
    const [one, two] = await Promise.all([claim(p), claim(p)]);
    expect(one.body.data.coins + two.body.data.coins).toBe(360);
    expect(one.body.data.gems + two.body.data.gems).toBe(10);
    const after = await wallet(p);
    expect(after.coins - before.coins).toBe(360);
    expect(after.gems - before.gems).toBe(10);
    expect((await claim(p)).body.data).toEqual({ levels: [], coins: 0, gems: 0, items: [] });
  });

  it('pays a level’s cosmetic once, also to a player who opened that level before it was published', async () => {
    const p = await player();
    await setLevel(p, 10);
    const first = await claim(p);
    expect(first.body.data).toMatchObject({ items: [] });
    await publishSynthetic(
      h,
      {
        releaseId: 'r-players-2',
        seq: 2,
        config: { flags: { friends: true }, xp: { itemEvery: 10, itemRewards: ['frame_chalk'] } },
      },
      'r-players-1',
    );
    const track = await call(h, 'GET', '/v1/me/level-rewards', { token: p.tok });
    expect(track.body.data.ready).toEqual([
      expect.objectContaining({ level: 10, coins: 0, gems: 0, item: expect.objectContaining({ name: '粉筆框' }) }),
    ]);
    const [one, two] = await Promise.all([claim(p), claim(p)]);
    expect([...one.body.data.items, ...two.body.data.items]).toEqual(['粉筆框']);
    expect((await claim(p)).body.data).toEqual({ levels: [], coins: 0, gems: 0, items: [] });
  });

  it('keeps a guest’s gem level until an account is linked', async () => {
    const id = randomUUID();
    const guest = { id, tok: await token(h, id, { guest: true, expInS: 86_400 }) };
    await call(h, 'GET', '/v1/me', { token: guest.tok });
    await setLevel(guest, 5);
    expect((await claim(guest)).body.data).toMatchObject({ levels: [2, 3, 4], coins: 120, gems: 0 });
    expect((await claim(guest)).body.error?.code).toBe('GUEST_NOT_ALLOWED');
    const linked = { id, tok: await token(h, id, { providers: ['google'], expInS: 86_400 }) };
    expect((await claim(linked)).body.data).toMatchObject({ levels: [5], coins: 200, gems: 10 });
  });
});
