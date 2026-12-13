/**
 * The launch cosmetic catalog (spec section 9) against real PostgreSQL: every draft row the CMS seeds from
 * art/manifest.json fits content.release_shop_items, all 11 item types list in the shop, a bundle grants its contents,
 * and each equippable type fits its slot. Prices here are test values only; real prices are Owner decisions.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credit } from '../src/services/wallet';
import { newId } from '../src/lib/ids';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

interface SeedRow {
  collection: string;
  source?: string;
  item: {
    id: string;
    type: string;
    name: string;
    description?: string;
    rarity: string;
    asset_id: string;
    sort?: number;
    status: string;
    bundle_items?: string[];
    price?: number;
    currency?: string;
  };
}

const seeds = JSON.parse(
  readFileSync(new URL('../../../infra/directus/schema/seed-items.json', import.meta.url), 'utf8'),
) as { items: SeedRow[] };
const art = seeds.items.filter((s) => s.source === 'art-manifest').map((s) => s.item);
const TYPES = [
  'avatar',
  'frame',
  'nameplate',
  'title',
  'emote_pack',
  'bundle',
  'profile_background',
  'battle_background',
  'vs_banner',
  'answer_effect',
  'victory_animation',
];

let h: Harness;
let rel: string;

beforeAll(async () => {
  h = await setup('shop_catalog');
  await publishSynthetic(h, { releaseId: 'r-cat-1', seq: 1, shop: false });
  const [active] = await h.admin<{ release_id: string }[]>`
    SELECT release_id FROM content.active_release WHERE id = 1`;
  rel = active!.release_id;
  for (const i of art)
    await h.admin`INSERT INTO content.release_shop_items (release_id, item_id, item_type, name, description, rarity,
                    currency, price, asset_id, sort, bundle_items)
                  VALUES (${rel}, ${i.id}, ${i.type}, ${i.name}, ${i.description ?? ''}, ${i.rarity}, 'coins', 10,
                          ${i.asset_id}, ${i.sort ?? 0}, ${i.bundle_items ?? []})`;
});
afterAll(async () => h?.close());

async function player() {
  const id = uid();
  const tok = await token(h, id);
  await call(h, 'GET', '/v1/me', { token: tok });
  await h.api.begin((tx) =>
    credit(tx, id, 'coins', 10_000, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
  );
  return { id, tok };
}

async function buy(tok: string, itemId: string) {
  const q = await call(h, 'POST', '/v1/shop/quotes', { token: tok, body: { itemId }, idem: idemKey() });
  expect(q.status, JSON.stringify(q.body.error)).toBe(201);
  return call(h, 'POST', '/v1/shop/purchases', { token: tok, body: { quoteId: q.body.data.quoteId }, idem: idemKey() });
}

describe('launch cosmetic catalog', () => {
  it('seeds drafts only, with no commercial settings', () => {
    expect(art.length).toBe(75);
    for (const i of art) {
      expect(i.status).toBe('draft');
      expect(i.price).toBeUndefined();
      expect(i.currency).toBeUndefined();
    }
  });

  it('lists every one of the 11 item types once priced and approved', async () => {
    const { tok } = await player();
    const r = await call(h, 'GET', '/v1/shop', { token: tok });
    expect(r.status).toBe(200);
    const items = r.body.data.items as { itemId: string; type: string }[];
    expect(new Set(items.map((i) => i.type))).toEqual(new Set(TYPES));
    expect(items.length).toBe(art.length);
  });

  it('a bundle grants its contents, and a bundle with an owned part cannot be bought', async () => {
    const bundle = art.find((i) => i.type === 'bundle')!;
    const { tok } = await player();
    const p = await buy(tok, bundle.id);
    expect(p.status, JSON.stringify(p.body.error)).toBe(200);
    expect(new Set(p.body.data.granted)).toEqual(new Set([bundle.id, ...bundle.bundle_items!]));
    const { tok: other } = await player();
    expect((await buy(other, bundle.bundle_items![0]!)).status).toBe(200);
    const again = await buy(other, bundle.id);
    expect(again.body.error?.code).toBe('ALREADY_OWNED');
  });

  it('each equippable type fits only its own slot', async () => {
    const { tok } = await player();
    for (const type of TYPES.filter((t) => t !== 'bundle' && t !== 'emote_pack')) {
      const item = art.find((i) => i.type === type)!;
      expect((await buy(tok, item.id)).status).toBe(200);
      const ok = await call(h, 'POST', '/v1/me/equipment', {
        token: tok,
        body: { slot: type, itemId: item.id },
        idem: idemKey(),
      });
      expect(ok.status, `${type}: ${JSON.stringify(ok.body.error)}`).toBe(200);
      const wrong = TYPES.find((t) => t !== type && t !== 'bundle' && t !== 'emote_pack')!;
      const bad = await call(h, 'POST', '/v1/me/equipment', {
        token: tok,
        body: { slot: wrong, itemId: item.id },
        idem: idemKey(),
      });
      expect(bad.body.error?.code).toBe('VALIDATION_FAILED');
    }
  });
});
