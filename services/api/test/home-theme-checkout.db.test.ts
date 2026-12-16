import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAUNCH_HOME_THEMES } from '@ka/shared';
import { syntheticManifest } from '../src/dev/synthetic';
import { newId } from '../src/lib/ids';
import { activate, ManifestZ, manifestHash, publish } from '../src/services/releases';
import { credit } from '../src/services/wallet';
import { call, idemKey, setup, token, uid, type Harness } from './helpers';

describe.skipIf(!process.env.TEST_DATABASE_URL)('home theme checkout across signed releases', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup('theme_checkout');
  }, 60_000);
  afterAll(async () => h?.close());

  async function release(version: number, expectedActive: string | null, enabled = true) {
    const releaseId = `theme-release-${version}`;
    const manifest = ManifestZ.parse(
      syntheticManifest({
        releaseId,
        seq: version,
        config: { flags: { purchases: true, dynamicHomeThemes: enabled } },
      }),
    );
    manifest.shopItems.push({
      itemId: 'lobby-theme',
      type: 'home_theme',
      name: 'Frozen Lobby',
      description: '',
      rarity: 'common',
      currency: 'coins',
      price: 10,
      priceVersion: 1,
      assetId: `frozen-lobby-v${version}`,
      sort: 0,
      isDefault: false,
      bundleItems: [],
      themeManifest: { ...LAUNCH_HOME_THEMES[0]!.manifest, theme_id: 'frozen-lobby', version },
    });
    await publish(
      h.api,
      { manifest, manifestHash: await manifestHash(manifest) },
      {
        poolGate: 'warn',
        activate: { expectedActive },
        actor: 'test',
        now: h.clock.now(),
      },
    );
    return releaseId;
  }

  it('does not charge a previous preview after the published theme changes at the same price', async () => {
    const first = await release(1, null);
    const player = uid();
    const tok = await token(h, player);
    const auth = { token: tok };
    await call(h, 'GET', '/v1/me', auth);
    await h.api.begin((tx) =>
      credit(tx, player, 'coins', 50, { sourceType: 'TEST_GRANT', sourceId: newId(), transactionGroup: newId() }),
    );
    const catalog = () => call(h, 'GET', '/v1/catalog/themes', { headers: { 'X-Client-Version': '1.0.0' } });
    const quote = (themeAssetId?: string) =>
      call(h, 'POST', '/v1/shop/quotes', { ...auth, body: { itemId: 'lobby-theme', themeAssetId } });
    const purchase = (quoteId: string, idem = idemKey()) =>
      call(h, 'POST', '/v1/shop/purchases', { ...auth, body: { quoteId }, idem });
    const equip = (itemId: string | null) =>
      call(h, 'POST', '/v1/me/equipment', { ...auth, body: { slot: 'home_theme', itemId } });
    const wallet = () => call(h, 'GET', '/v1/me', auth);
    const equipment = () => call(h, 'GET', '/v1/me/equipment', auth);

    expect((await catalog()).body.data.themes).toEqual(
      expect.arrayContaining([expect.objectContaining({ assetId: 'frozen-lobby-v1' })]),
    );
    expect((await equip('lobby-theme')).status).toBe(403);
    const previous = await quote();
    expect(previous.status).toBe(201);
    const second = await release(2, first);
    expect((await quote('frozen-lobby-v1')).body.error?.code).toBe('PRICE_CHANGED');
    const refused = await purchase(previous.body.data.quoteId);
    expect(refused.body.error?.code).toBe('PRICE_CHANGED');
    expect((await wallet()).body.data.wallet.coins).toBe(50);

    const current = await quote('frozen-lobby-v2');
    const key = idemKey();
    const paid = await purchase(current.body.data.quoteId, key);
    expect(paid.status).toBe(200);
    expect((await purchase(current.body.data.quoteId, key)).body.data).toEqual(paid.body.data);
    expect((await wallet()).body.data.wallet.coins).toBe(40);
    expect((await equip('lobby-theme')).status).toBe(200);
    expect((await equipment()).body.data.home_theme.assetId).toBe('frozen-lobby-v2');

    const disabled = await release(3, second, false);
    expect((await catalog()).body.data.enabled).toBe(false);
    expect((await equip('lobby-theme')).body.error?.code).toBe('MODE_DISABLED');
    await h.api.begin((tx) => activate(tx, second, disabled, 'test', 'restore selected theme', h.clock.now()));
    expect((await equipment()).body.data.home_theme.assetId).toBe('frozen-lobby-v2');
    const stranger = { token: await token(h, uid()) };
    await call(h, 'GET', '/v1/me', stranger);
    expect(
      (
        await call(h, 'POST', '/v1/me/equipment', {
          ...stranger,
          body: { slot: 'home_theme', itemId: null },
        })
      ).status,
    ).toBe(200);
    expect((await equipment()).body.data.home_theme.assetId).toBe('frozen-lobby-v2');
    const [privileges] = await h.admin`SELECT
      has_table_privilege('anon', 'economy.equipment', 'DELETE') AS anon_can_delete,
      has_table_privilege('authenticated', 'economy.equipment', 'DELETE') AS authenticated_can_delete,
      has_table_privilege('ka_api', 'economy.inventory', 'DELETE') AS api_can_delete_inventory`;
    expect(privileges).toEqual({
      anon_can_delete: false,
      authenticated_can_delete: false,
      api_can_delete_inventory: false,
    });
    expect((await equip(null)).status).toBe(200);
    expect((await equipment()).body.data.home_theme).toBeUndefined();
    expect((await equip('lobby-theme')).status).toBe(200);
    expect((await equipment()).body.data.home_theme.assetId).toBe('frozen-lobby-v2');
  });
});
