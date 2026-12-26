/**
 * Cosmetic art in player responses (ASSET-09): the CDN base once, list hashes in the catalog and rotation, detail and
 * equipped hashes with render parameters on tap, equipped art in equipment and the wardrobe, and art left out when the
 * flag is off, the version is revoked, the type is not drawn by the app, or the app is too old.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, variantsFor } from '@ka/shared';
import { syntheticManifest, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import { forgetRevoked, REVOKED_CACHE_MS } from '../src/services/cosmetic-art';
import type { CosmeticAssetVersion } from '../src/services/cosmetic-release';
import { ManifestZ, manifestHash, publish } from '../src/services/releases';
import { cosmeticVersion, shopItem } from './cosmetic-fixtures';
import { call, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let seq = 0;
let active: string | null = null;
const V = '1.0.0';

const avatar = cosmeticVersion('avatar', 'avatar-shiba', { render: {} });
const nameplate = cosmeticVersion('nameplate', 'nameplate-gold');
const newer = cosmeticVersion('avatar', 'avatar-future', { minAppVersion: '9.0.0' });
const background = cosmeticVersion('profile_background', 'profile_background-sea');
const past = new Date(Date.parse('2026-01-01T00:00:00Z')).toISOString();

async function release(flag: boolean) {
  seq++;
  const base = syntheticManifest({ releaseId: `r-art-${seq}`, seq, seed: 'art' }) as Record<string, unknown>;
  const versions: CosmeticAssetVersion[] = [avatar, nameplate, newer, background];
  const manifest = ManifestZ.parse({
    ...base,
    config: {
      ...TEST_CONFIG_LAYER,
      flags: { ...TEST_CONFIG_LAYER.flags, cosmeticAssets: flag, wardrobe: true, shopRotation: true },
    },
    shopItems: [
      shopItem('av-shiba', 'avatar', 'avatar-shiba', { assetVersionId: avatar.assetVersionId, sort: 1 }),
      shopItem('np-gold', 'nameplate', 'nameplate-gold', { assetVersionId: nameplate.assetVersionId, sort: 2 }),
      shopItem('av-future', 'avatar', 'avatar-future', { assetVersionId: newer.assetVersionId, sort: 3 }),
      shopItem('av-plain', 'avatar', 'avatar-plain', { sort: 4 }),
      // an off-sale background is still shown to its owners, now with its art (the app draws backgrounds)
      shopItem('bg-sea', 'profile_background', 'profile_background-sea', {
        assetVersionId: background.assetVersionId,
        availableTo: past,
        sort: 5,
      }),
      shopItem('set-stage', 'bundle', 'bundle-stage', { bundleItems: ['av-shiba', 'np-gold'], sort: 6 }),
    ],
    cosmeticAssets: versions,
  });
  const r = await publish(
    h.api,
    { manifest, manifestHash: await manifestHash(manifest) },
    {
      poolGate: 'warn',
      activate: { expectedActive: active },
      actor: 'test',
      now: h.clock.now(),
      cosmeticStore: null,
      requireCosmeticFiles: false,
    },
  );
  expect(r.status).toBe('VERIFIED');
  clearConfigCache();
  active = manifest.releaseId;
}

async function player() {
  const id = uid();
  const tok = await token(h, id);
  await call(h, 'GET', '/v1/me', { token: tok });
  for (const item of ['av-shiba', 'bg-sea'])
    await h.api`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${id}, ${item}, 'REWARD')`;
  return { id, tok };
}

const get = (path: string, tok: string, version: string | null = V, extra: Record<string, string> = {}) =>
  call(h, 'GET', path, { token: tok, headers: { ...(version ? { 'X-Client-Version': version } : {}), ...extra } });

const list = ['icon', 'thumb'];

beforeAll(async () => {
  h = await setup('cosmetic_art');
  await release(true);
});
afterAll(async () => h?.close());

describe('catalog (list variants, cdn once, ETag)', () => {
  it('shows a set by its own items, with their pictures, even when they are on another page', async () => {
    const { tok } = await player();
    const r = await get('/v1/shop/catalog?limit=50&type=bundle', tok);
    expect(r.status).toBe(200);
    expect(r.body.data.items).toHaveLength(1);
    const [avatarIn, plateIn, ...rest] = r.body.data.items[0].contents;
    expect(rest).toEqual([]);
    expect(avatarIn).toMatchObject({ itemId: 'av-shiba', type: 'avatar', owned: true });
    expect(avatarIn.art.av).toBe(avatar.assetVersionId);
    expect(plateIn).toMatchObject({ itemId: 'np-gold', type: 'nameplate', owned: false });
    expect(r.body.data.cdn).toBe(DEFAULT_CONFIG.cosmetics.cdnBaseUrl);
  });

  it('carries list hashes for drawable, unrevoked versions the app can show', async () => {
    const { tok } = await player();
    const r = await get('/v1/shop/catalog?limit=50', tok);
    expect(r.status).toBe(200);
    expect(r.body.data.cdn).toBe(DEFAULT_CONFIG.cosmetics.cdnBaseUrl);
    const by = Object.fromEntries(r.body.data.items.map((i: { itemId: string }) => [i.itemId, i]));
    expect(by['av-shiba'].art).toEqual({
      av: avatar.assetVersionId,
      f: Object.fromEntries(list.map((n) => [n, avatar.files[n]!.sha256])),
    });
    expect(Object.keys(by['np-gold'].art.f).sort()).toEqual(['full', 'preview_short']);
    expect(by['av-plain'].art).toBeUndefined();
    expect(by['av-future'].art).toBeUndefined(); // needs app 9.0.0
    expect(by['bg-sea'].owned).toBe(true);
    expect(by['bg-sea'].art?.av).toBe(background.assetVersionId); // drawn by the app, so owners get the art
    // no item carries the CDN itself
    expect(JSON.stringify(r.body.data.items)).not.toContain('https://');

    const future = await get('/v1/shop/catalog?limit=50', tok, '9.0.0');
    expect(future.body.data.items.find((i: { itemId: string }) => i.itemId === 'av-future').art.av).toBe(
      newer.assetVersionId,
    );
    // an app that does not say its version gets no art at all
    const unknown = await get('/v1/shop/catalog?limit=50', tok, null);
    expect(unknown.body.data.cdn).toBeUndefined();
    expect(unknown.body.data.items.some((i: { art?: unknown }) => i.art)).toBe(false);
  });

  it('answers 304 to the same ETag and a new ETag when the art changes', async () => {
    const { tok } = await player();
    const first = await h.app.request('/v1/shop/catalog?limit=50', {
      headers: { Authorization: `Bearer ${tok}`, 'X-Client-Version': V },
    });
    const etag = first.headers.get('ETag')!;
    expect(etag).toMatch(/^W\/"[a-f0-9]{64}"$/);
    expect(first.headers.get('Cache-Control')).toBe('private, no-cache');
    const again = await h.app.request('/v1/shop/catalog?limit=50', {
      headers: { Authorization: `Bearer ${tok}`, 'X-Client-Version': V, 'If-None-Match': etag },
    });
    expect(again.status).toBe(304);
    const older = await h.app.request('/v1/shop/catalog?limit=50', {
      headers: { Authorization: `Bearer ${tok}`, 'X-Client-Version': '9.0.0', 'If-None-Match': etag },
    });
    expect(older.status).toBe(200);
  });
});

describe('item detail art', () => {
  it('sends detail and equipped variants with render parameters, cached privately for five minutes', async () => {
    const { tok } = await player();
    const r = await get('/v1/shop/items/np-gold/art', tok);
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('private, max-age=300');
    expect(r.headers.get('ETag')).toMatch(/^W\//);
    expect(r.body.data.cdn).toBe(DEFAULT_CONFIG.cosmetics.cdnBaseUrl);
    expect(r.body.data.art.av).toBe(nameplate.assetVersionId);
    expect(Object.keys(r.body.data.art.f).sort()).toEqual(variantsFor('nameplate', ['detail', 'equipped']).sort());
    expect(Object.keys(r.body.data.art.f)).toContain('full');
    expect(r.body.data.art.render).toEqual({});
    const plain = await get('/v1/shop/items/av-plain/art', tok);
    expect(plain.body.data).toEqual({ itemId: 'av-plain', type: 'avatar', art: null });
    expect((await get('/v1/shop/items/no-such-item/art', tok)).status).toBe(404);
    expect((await get('/v1/shop/items/BAD!/art', tok)).status).toBe(400);
  });
});

describe('equipment, wardrobe and rotation', () => {
  it('equipment carries the equipped variants and render; the wardrobe adds list art for the shelf', async () => {
    const { tok } = await player();
    const eq = await call(h, 'POST', '/v1/me/equipment', {
      token: tok,
      body: { slot: 'avatar', itemId: 'av-shiba' },
      idem: randomUUID(),
    });
    expect(eq.status, JSON.stringify(eq.body.error)).toBe(200);
    const r = await get('/v1/me/equipment', tok);
    expect(r.body.data.cdn).toBe(DEFAULT_CONFIG.cosmetics.cdnBaseUrl);
    expect(r.body.data.avatar).toMatchObject({ itemId: 'av-shiba', assetId: 'avatar-shiba' });
    expect(Object.keys(r.body.data.avatar.art.f).sort()).toEqual(['thumb']);
    expect(r.body.data.avatar.art.render).toEqual({});

    const w = await get('/v1/me/wardrobe', tok);
    expect(w.status, JSON.stringify(w.body.error)).toBe(200);
    expect(w.body.data.cdn).toBe(DEFAULT_CONFIG.cosmetics.cdnBaseUrl);
    expect(w.body.data.equippedArt.avatar.av).toBe(avatar.assetVersionId);
    const shelf = w.body.data.items.find((i: { itemId: string }) => i.itemId === 'av-shiba');
    expect(Object.keys(shelf.art.f).sort()).toEqual(list);
  });

  it('delivers complete cards for the rotation even before the player pages to those items', async () => {
    const { tok } = await player();
    const first = await get('/v1/shop/catalog?limit=1', tok);
    const full = await get('/v1/shop/catalog?limit=50', tok);
    const result = await get('/v1/shop/rotation', tok);
    expect(result.status).toBe(200);
    const { featured, weekly, daily, items, art } = result.body.data;
    const idSet = new Set([...featured, ...weekly, ...daily]);
    const expected = full.body.data.items
      .filter((i: { itemId: string }) => idSet.has(i.itemId))
      .map(({ art: _art, ...item }: { art?: unknown; itemId: string }) => item);
    expect(items).toEqual(expected);
    expect(items.some((i: { itemId: string }) => i.itemId !== first.body.data.items[0].itemId)).toBe(true);
    expect(items.some((i: { itemId: string; owned: boolean }) => i.itemId === 'av-shiba' && i.owned)).toBe(true);
    expect(items.some((i: { itemId: string }) => i.itemId === 'bg-sea')).toBe(false);
    expect(Object.keys(art)).not.toContain('av-future');
  });

  it('rotation names art by item id for the items it shows', async () => {
    const { tok } = await player();
    const r = await get('/v1/shop/rotation', tok);
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    const shown = [...r.body.data.featured, ...r.body.data.weekly, ...r.body.data.daily];
    for (const [id, art] of Object.entries(r.body.data.art ?? {})) {
      expect(shown).toContain(id);
      expect(
        Object.keys((art as { f: object }).f).every((n) => ['icon', 'thumb', 'full', 'preview_short'].includes(n)),
      ).toBe(true);
    }
    if (shown.includes('np-gold')) expect(r.body.data.art['np-gold'].av).toBe(nameplate.assetVersionId);
  });
});

describe('revocation and the flag', () => {
  it('a revoked version stops being sent within the cache window, and comes back after unrevoke', async () => {
    const { tok } = await player();
    const art = async () =>
      (await get('/v1/shop/catalog?limit=50', tok)).body.data.items.find(
        (i: { itemId: string }) => i.itemId === 'av-shiba',
      ).art;
    expect(await art()).toBeDefined();
    await h.api`INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
      VALUES (${avatar.assetVersionId}, 'REVOKE', 'rights complaint (test)', 'test')`;
    // this worker read the set a moment ago: it may keep it for up to a minute
    expect(await art()).toBeDefined();
    h.clock.advance(REVOKED_CACHE_MS);
    expect(await art()).toBeUndefined();
    // ownership is untouched
    expect(
      (await get('/v1/shop/catalog?limit=50', tok)).body.data.items.find(
        (i: { itemId: string }) => i.itemId === 'av-shiba',
      ).owned,
    ).toBe(true);
    await h.api`INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
      VALUES (${avatar.assetVersionId}, 'UNREVOKE', 'cleared (test)', 'test')`;
    forgetRevoked();
    expect(await art()).toBeDefined();
  });

  it('with the flag off the responses look exactly as before cosmetic art', async () => {
    await release(false);
    const { tok } = await player();
    const r = await get('/v1/shop/catalog?limit=50', tok);
    expect(r.body.data.cdn).toBeUndefined();
    expect(r.body.data.items.some((i: { art?: unknown }) => 'art' in i)).toBe(false);
    const d = await get('/v1/shop/items/av-shiba/art', tok);
    expect(d.body.data).toEqual({ itemId: 'av-shiba', type: 'avatar', art: null });
    const e = await get('/v1/me/equipment', tok);
    expect(e.body.data.cdn).toBeUndefined();
  });
});
