/**
 * Opponent cosmetic sync against real PostgreSQL: room tickets carry the player's equipped public cosmetics only while
 * `flags.opponentCosmetics` is on, and GET /v1/cosmetics/looks resolves only look items of the active release. Item
 * ids and names here are synthetic test data.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyToken, type WsTicketClaims } from '@ka/shared';
import { SECRETS, call, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
let rel: string;
const ITEMS = [
  { id: 'oc-av-1', type: 'avatar' },
  { id: 'oc-fr-1', type: 'frame' },
  { id: 'oc-ti-1', type: 'title' },
  { id: 'oc-bg-1', type: 'profile_background' },
];

beforeAll(async () => {
  h = await setup('opponent_cosmetics', { start: Date.now() });
  const r = await publishSynthetic(h, {
    releaseId: 'r-oc-1',
    seq: 1,
    config: { flags: { opponentCosmetics: true, friends: true } },
  } as never);
  topicId = r.manifest.topics[0]!.topicId;
  const [active] = await h.admin<{ release_id: string }[]>`SELECT release_id FROM content.active_release WHERE id = 1`;
  rel = active!.release_id;
  for (const [n, i] of ITEMS.entries())
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, description, rarity,
                    currency, price, asset_id, sort, bundle_items)
                  VALUES (${rel}, ${i.id}, ${i.type}, ${i.id}, '', 'common', 'coins', 10, ${i.id}, ${n}, ${[]})`;
});
afterAll(async () => h?.close());

const ROOM = {
  answerMode: 'MULTIPLE_CHOICE',
  topicIds: [] as string[],
  difficulty: 'MIXED',
  questionCount: 10,
  timeLimitMs: 15_000,
  maxPlayers: 4,
};

async function wear(userId: string, items: Record<string, string>) {
  for (const [slot, itemId] of Object.entries(items)) {
    await h.admin`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${userId}, ${itemId}, 'REWARD')`;
    await h.admin`INSERT INTO economy.equipment (user_id, slot, item_id) VALUES (${userId}, ${slot}, ${itemId})`;
  }
}

async function claims(ticket: string) {
  return verifyToken<WsTicketClaims>(SECRETS.ticket, ticket, h.clock.now());
}

describe('opponent cosmetics (flag on)', () => {
  it('shows what a friend wears in the friend list, by item id only', async () => {
    const [mine, friend] = [uid(), uid()];
    const tok = await token(h, mine);
    await call(h, 'GET', '/v1/me', { token: tok });
    await call(h, 'GET', '/v1/me', { token: await token(h, friend) });
    await wear(friend, { avatar: 'oc-av-1', frame: 'oc-fr-1' });
    await h.admin`INSERT INTO game.friendships (user_lo, user_hi)
      VALUES (least(${mine}::uuid, ${friend}::uuid), greatest(${mine}::uuid, ${friend}::uuid))`;
    const r = await call(h, 'GET', '/v1/friends', { token: tok });
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(r.body.data.friends).toMatchObject([{ userId: friend, looks: { avatar: 'oc-av-1', frame: 'oc-fr-1' } }]);
  });

  it('puts the host and a joining friend’s equipped look items on their room tickets', async () => {
    const host = uid();
    const friend = uid();
    const hostTok = await token(h, host);
    const friendTok = await token(h, friend);
    expect((await call(h, 'GET', '/v1/me', { token: hostTok })).status).toBe(200);
    expect((await call(h, 'GET', '/v1/me', { token: friendTok })).status).toBe(200);
    await wear(host, { avatar: 'oc-av-1', frame: 'oc-fr-1' });

    const created = await call(h, 'POST', '/v1/rooms', { token: hostTok, body: { ...ROOM, topicIds: [topicId] } });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    expect((await claims(created.body.data.ws.ticket))?.looks).toEqual({ avatar: 'oc-av-1', frame: 'oc-fr-1' });

    // a player wearing nothing gets a ticket without the field, exactly as before the feature
    const joined = await call(h, 'POST', '/v1/rooms/join', {
      token: friendTok,
      body: { code: created.body.data.code },
    });
    expect(joined.status, JSON.stringify(joined.body.error)).toBe(200);
    expect((await claims(joined.body.data.ws.ticket))?.looks).toBeUndefined();
  });

  it('resolves only look items of the active release and validates the id list', async () => {
    const tok = await token(h, uid());
    const r = await call(h, 'GET', '/v1/cosmetics/looks?items=oc-av-1,oc-ti-1,oc-bg-1,missing-item', {
      token: tok,
    });
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(Object.keys(r.body.data.items).sort()).toEqual(['oc-av-1', 'oc-ti-1']);
    expect(r.body.data.items['oc-av-1']).toMatchObject({ type: 'avatar', name: 'oc-av-1', assetId: 'oc-av-1' });

    const bad = await call(h, 'GET', '/v1/cosmetics/looks?items=Bad%20Id', { token: tok });
    expect(bad.body.error?.code).toBe('VALIDATION_FAILED');
    const tooMany = Array.from({ length: 65 }, (_, i) => `x-${i}`).join(',');
    expect((await call(h, 'GET', `/v1/cosmetics/looks?items=${tooMany}`, { token: tok })).body.error?.code).toBe(
      'VALIDATION_FAILED',
    );
    expect((await call(h, 'GET', '/v1/cosmetics/looks?items=oc-av-1')).status).toBe(401);
  });
});

describe('opponent cosmetics (flag off)', () => {
  it('issues tickets without looks and closes the lookup', async () => {
    await publishSynthetic(
      h,
      { releaseId: 'r-oc-2', seq: 2, config: { flags: { opponentCosmetics: false } } } as never,
      rel,
    );
    const host = uid();
    const hostTok = await token(h, host);
    expect((await call(h, 'GET', '/v1/me', { token: hostTok })).status).toBe(200);
    const [active] = await h.admin<
      { release_id: string }[]
    >`SELECT release_id FROM content.active_release WHERE id = 1`;
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, description, rarity,
                    currency, price, asset_id, sort, bundle_items)
                  VALUES (${active!.release_id}, 'oc-av-1', 'avatar', 'oc-av-1', '', 'common', 'coins', 10, 'oc-av-1', 0, ${[]})`;
    await wear(host, { avatar: 'oc-av-1' });
    const topics = await h.admin<{ topic_id: string }[]>`
      SELECT topic_id FROM content.release_topics WHERE release_id = ${active!.release_id} LIMIT 1`;
    const created = await call(h, 'POST', '/v1/rooms', {
      token: hostTok,
      body: { ...ROOM, topicIds: [topics[0]?.topic_id ?? topicId] },
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    expect((await claims(created.body.data.ws.ticket))?.looks).toBeUndefined();
    const r = await call(h, 'GET', '/v1/cosmetics/looks?items=oc-av-1', { token: hostTok });
    expect(r.body.error?.code).toBe('FEATURE_UNAVAILABLE');
  });
});
