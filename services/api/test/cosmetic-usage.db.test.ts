/**
 * Cosmetic usage aggregate (ASSET-10): owners and equippers per item and per asset version, on-sale state and the
 * releases that list an item, counts only, with deleted accounts left out.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticManifest, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import type { CosmeticAssetVersion } from '../src/services/cosmetic-release';
import { ManifestZ, manifestHash, publish } from '../src/services/releases';
import { cosmeticVersion, shopItem } from './cosmetic-fixtures';
import { call, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
let seq = 0;
let active: string | null = null;

const v1 = cosmeticVersion('avatar', 'avatar-usage', { version: 1 });
const v2 = cosmeticVersion('avatar', 'avatar-usage', { version: 2 });
const plate = cosmeticVersion('nameplate', 'nameplate-usage');
const past = '2026-01-01T00:00:00.000Z';

async function release(avatarVersion: CosmeticAssetVersion) {
  seq++;
  const base = syntheticManifest({ releaseId: `r-usage-${seq}`, seq, seed: 'usage' }) as Record<string, unknown>;
  const manifest = ManifestZ.parse({
    ...base,
    config: { ...TEST_CONFIG_LAYER, flags: { ...TEST_CONFIG_LAYER.flags, cosmeticAssets: true } },
    shopItems: [
      shopItem('av-usage', 'avatar', 'avatar-usage', { assetVersionId: avatarVersion.assetVersionId, sort: 1 }),
      shopItem('np-usage', 'nameplate', 'nameplate-usage', {
        assetVersionId: plate.assetVersionId,
        availableTo: past,
        sort: 2,
      }),
      shopItem('av-none', 'avatar', 'avatar-none', { sort: 3 }),
    ],
    cosmeticAssets: [v1, v2, plate].filter((v) => v === avatarVersion || v === plate),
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

async function player(items: string[], equip: string[] = []) {
  const id = uid();
  await call(h, 'GET', '/v1/me', { token: await token(h, id) });
  for (const item of items)
    await h.api`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${id}, ${item}, 'REWARD')`;
  for (const item of equip)
    await h.admin`INSERT INTO economy.equipment (user_id, slot, item_id)
                  SELECT ${id}, item_type, item_id FROM content.release_shop_items
                   WHERE item_id = ${item} AND release_id = ${active}`;
  return id;
}

type Usage = {
  generatedAt: string;
  items: {
    itemId: string;
    itemType: string;
    assetVersionId: string | null;
    owners: number;
    equipped: number;
    onSale: boolean;
    releases: string[];
  }[];
  versions: {
    assetVersionId: string;
    assetId: string;
    version: number;
    owners: number;
    equipped: number;
    onSale: boolean;
    releases: number;
  }[];
};

async function usage(): Promise<Usage> {
  const r = await signedCall(h, 'GET', '/internal/analytics/cosmetics', undefined, SECRETS.publishSigning);
  expect(r.status).toBe(200);
  return r.body.data as Usage;
}

beforeAll(async () => {
  h = await setup('cosmetic_usage');
  await release(v1);
  await release(v2);
});
afterAll(async () => h?.close());

describe('/internal/analytics/cosmetics', () => {
  it('counts owners and equippers per item and version, without user ids, leaving deleted accounts out', async () => {
    const a = await player(['av-usage', 'np-usage'], ['av-usage']);
    await player(['av-usage']);
    const gone = await player(['av-usage', 'np-usage'], ['av-usage', 'np-usage']);
    await h.admin`UPDATE game.profiles SET deleted_at = now() WHERE user_id = ${gone}`;

    const u = await usage();
    const text = JSON.stringify(u);
    for (const id of [a, gone]) expect(text).not.toContain(id);

    const av = u.items.find((i) => i.itemId === 'av-usage')!;
    expect(av).toMatchObject({
      itemType: 'avatar',
      assetVersionId: v2.assetVersionId,
      owners: 2,
      equipped: 1,
      onSale: true,
    });
    expect(av.releases).toEqual(['r-usage-2', 'r-usage-1']);
    expect(u.items.find((i) => i.itemId === 'np-usage')).toMatchObject({ owners: 1, equipped: 0, onSale: false });
    expect(u.items.find((i) => i.itemId === 'av-none')).toMatchObject({ assetVersionId: null, owners: 0 });

    const byVersion = new Map(u.versions.map((v) => [v.assetVersionId, v]));
    // the active release shows version 2, so its owners count there; version 1 is only history now
    expect(byVersion.get(v2.assetVersionId)).toMatchObject({
      version: 2,
      owners: 2,
      equipped: 1,
      onSale: true,
      releases: 1,
    });
    expect(byVersion.get(v1.assetVersionId)).toMatchObject({
      version: 1,
      owners: 0,
      equipped: 0,
      onSale: false,
      releases: 1,
    });
    expect(byVersion.get(plate.assetVersionId)).toMatchObject({ owners: 1, onSale: false, releases: 2 });
  });

  it('needs the publish signature', async () => {
    expect((await h.app.request('/internal/analytics/cosmetics')).status).toBe(401);
  });
});
