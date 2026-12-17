// ASSET-14: the import plan over the real art manifest, and a run against an in-memory Directus that shows the
// second run creates nothing and an interrupted run reuses its uploaded files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetIdFor, directusClient, importKey, planImport, renderFor, runImport, stickerId } from './import.mjs';
import { COSMETIC_RENDER_DEFAULTS } from '../../infra/directus/extensions/ka-publish/src/cosmetic-registry.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(join(root, 'art/manifest.json'), 'utf8'));
const read = (p, { absolute = false } = {}) => {
  const full = absolute ? p : join(root, p);
  return existsSync(full) ? readFileSync(full) : null;
};

/** An in-memory Directus with the few endpoints the tool uses. */
function fakeDirectus() {
  const files = [];
  const rows = [];
  const shop = [];
  const calls = [];
  const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status });
  const filterOf = (u) => JSON.parse(new URL(u).searchParams.get('filter'));
  const fetcher = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push(`${init.method} ${path}`);
    if (init.headers.authorization !== 'Bearer owner-token') return json(null, 401);
    if (init.method === 'GET' && path === '/files') {
      const d = filterOf(url).description._eq;
      return json(files.filter((f) => f.description === d));
    }
    if (init.method === 'POST' && path === '/files') {
      const f = { id: `file-${files.length + 1}`, description: init.body.get('description') };
      files.push(f);
      return json(f);
    }
    if (init.method === 'GET' && path === '/items/ka_cosmetic_assets') {
      const a = filterOf(url).asset_id._eq;
      return json(
        rows
          .filter((r) => r.asset_id === a)
          .map((r) => ({ ...r, source: files.find((f) => f.id === r.source) ?? null })),
      );
    }
    if (init.method === 'POST' && path === '/items/ka_cosmetic_assets') {
      const r = { id: `row-${rows.length + 1}`, status: 'draft', ...JSON.parse(init.body) };
      rows.push(r);
      return json(r);
    }
    if (init.method === 'GET' && path === '/items/ka_shop_items') {
      const id = filterOf(url).id._eq;
      return json(shop.filter((s) => s.id === id));
    }
    if (init.method === 'POST' && path === '/items/ka_shop_items') {
      const s = JSON.parse(init.body);
      shop.push(s);
      return json(s);
    }
    return json(null, 404);
  };
  return { files, rows, shop, calls, client: directusClient('https://cms.test/', 'owner-token', fetcher) };
}

test('the plan lists every item of art/manifest.json once', () => {
  const plan = planImport(manifest, { read });
  assert.equal(plan.length, 196);
  assert.equal(new Set(plan.map((p) => p.artId)).size, 196);
  const imports = plan.filter((p) => p.action === 'import');
  assert.ok(imports.length > 0);
  // every importable item has a master of exactly the registry size, verified against the manifest hash
  for (const p of imports) assert.match(p.master.sha256, /^[0-9a-f]{64}$/);
  // non-cosmetic art is named as such, never imported
  for (const p of plan.filter((x) => ['topic_cover', 'achievement_badge'].includes(x.type)))
    assert.equal(p.action, 'skip');
  // titles have no 512 px raster in the repo: listed with what to do, not guessed
  for (const p of plan.filter((x) => x.type === 'title')) assert.match(p.reason, /512×512/);
});

test('asset ids, sticker ids and render parameters follow the CMS rules', () => {
  assert.equal(assetIdFor({ id: 'emote-pack-corgi-daily', type: 'emote_pack' }), 'emote_pack-corgi-daily');
  assert.equal(assetIdFor({ id: 'avatar-corgi-classic', type: 'avatar' }), 'avatar-corgi-classic');
  assert.equal(assetIdFor({ id: 'victory-corgi-jump', type: 'victory_animation' }), 'victory_animation-corgi-jump');
  for (const p of planImport(manifest, { read }).filter((x) => x.action === 'import')) {
    assert.match(p.assetId, /^[a-z_]+-[a-z0-9_-]{1,60}$/);
    assert.ok(p.assetId.startsWith(`${p.type}-`));
    // same top-level keys as the type's default render, so the CMS check accepts them
    for (const k of Object.keys(p.render)) assert.ok(k in COSMETIC_RENDER_DEFAULTS[p.type], `${p.type}.${k}`);
  }
  assert.equal(stickerId('emote-pack-corgi-daily--happy'), 'happy');
  const nameplate = manifest.items.find((i) => i.type === 'nameplate');
  assert.deepEqual(Object.keys(renderFor(nameplate).nineSlice).sort(), [
    'height',
    'left',
    'nameColour',
    'nameX',
    'right',
    'tile',
  ]);
});

test('a dry run writes nothing; the first run creates drafts; the second creates nothing', async () => {
  const plan = planImport(manifest, { read, only: ['avatar', 'emote_pack', 'bundle'] });
  const n = plan.filter((p) => p.action === 'import').length;
  const d = fakeDirectus();

  const dry = await runImport(plan, { client: d.client, dryRun: true, withShopItems: true });
  assert.equal(dry.length, n);
  assert.ok(dry.every((r) => r.outcome === 'would-create' && r.shopItem === 'would-create'));
  assert.ok(d.calls.every((c) => c.startsWith('GET ')));

  const first = await runImport(plan, { client: d.client, dryRun: false, withShopItems: true });
  assert.ok(
    first.every((r) => r.outcome === 'created' && r.shopItem === 'created'),
    JSON.stringify(first[0]),
  );
  assert.equal(d.rows.length, n);
  // drafts only, never approved, with the rights note and the registry's app version
  assert.ok(d.rows.every((r) => r.status === 'draft' && r.rights_ref && r.min_app_version));
  // emote packs carry their stickers as extra sources
  const pack = d.rows.find((r) => r.type === 'emote_pack');
  assert.ok(pack.extra_sources.length > 0);
  // shop items: drafts without a price (none given)
  assert.ok(d.shop.every((s) => s.status === 'draft' && s.price === undefined));

  const before = { files: d.files.length, rows: d.rows.length, shop: d.shop.length };
  const second = await runImport(plan, { client: d.client, dryRun: false, withShopItems: true });
  assert.ok(second.every((r) => r.outcome === 'exists' && r.shopItem === 'exists'));
  assert.deepEqual({ files: d.files.length, rows: d.rows.length, shop: d.shop.length }, before);
});

test('an interrupted run reuses the files it already uploaded', async () => {
  const plan = planImport(manifest, { read, only: ['frame'] });
  const d = fakeDirectus();
  const p = plan.find((x) => x.action === 'import');
  d.files.push({ id: 'file-early', description: importKey(p.assetId, 'master', p.master.sha256) });
  await runImport([p], { client: d.client, dryRun: false });
  assert.equal(d.rows[0].source, 'file-early');
  assert.equal(d.files.length, 1);
});

test('prices are only set when the Owner gives them', async () => {
  const plan = planImport(manifest, { read, only: ['avatar'] }).filter((p) => p.action === 'import');
  const d = fakeDirectus();
  await runImport(plan.slice(0, 2), {
    client: d.client,
    dryRun: false,
    withShopItems: true,
    prices: { [plan[0].artId]: { currency: 'coins', price: 300 } },
  });
  assert.deepEqual(
    d.shop.map((s) => s.price ?? null),
    [300, null],
  );
});
