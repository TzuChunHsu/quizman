#!/usr/bin/env node
/**
 * Bulk import of cosmetic art into the CMS (ASSET-14, docs/COSMETIC_ASSETS.md §15).
 *
 *   DIRECTUS_URL=https://cms.example DIRECTUS_TOKEN=<your own token> \
 *     node tools/cosmetics/import.mjs art/manifest.json [--dry-run] [--with-shop-items] [--prices prices.json]
 *       [--masters <dir>] [--only avatar,frame] [--rights-ref <text>] [--json]
 *
 * - Input: a folder described by `art/manifest.json` (tools/art/build.py), or the Phase 2 intake format, which uses the
 *   same item shape.
 * - Talks to the Directus API with the Owner's own token from the local shell. It never uses the publish-signing
 *   secret or any R2 credential, and it never approves anything: every row is created as a draft and the CMS
 *   rendering queue makes the files.
 * - Idempotent by asset id + master sha256: each uploaded file carries the key in its description, an existing row
 *   with that master is skipped, and an uploaded file without its row (an interrupted run) is reused.
 * - A dry run needs no token: without DIRECTUS_URL it lists what a first run would do; with it, it also says what
 *   already exists.
 * - Items whose type is not a shop cosmetic (topic covers, survival art, badges) are listed and left alone. A cosmetic
 *   without a raster file at the registry master size is listed as needing a master; put `<artId>.png` or `.webp` of
 *   that size in --masters to import it.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COSMETIC_TYPE_DATA,
  COSMETIC_TYPES,
} from '../../infra/directus/extensions/ka-publish/src/cosmetic-registry.js';

export const KEY_PREFIX = 'quizman-import';
export const DEFAULT_RIGHTS_REF = 'docs/ASSET_RIGHTS.md#generated-launch-art (tools/art, original work)';

/** Art ids that do not start with their type: the CMS asset id is `<type>-<rest>` (ASSET_ID_RE). */
const ART_PREFIXES = {
  emote_pack: 'emote-pack-',
  profile_background: 'profile-bg-',
  battle_background: 'battle-bg-',
  vs_banner: 'vs-banner-',
  answer_effect: 'answer-effect-',
  victory_animation: 'victory-',
};

export function assetIdFor(item) {
  const prefix = ART_PREFIXES[item.type];
  const rest =
    prefix && item.id.startsWith(prefix) ? item.id.slice(prefix.length) : item.id.replace(`${item.type}-`, '');
  return `${item.type}-${rest}`.toLowerCase();
}

const round = (x) => Math.round(x * 10000) / 10000;

/** Render parameters from the art manifest's fields, in the registry's shape; {} leaves the type default. */
export function renderFor(item) {
  const master = COSMETIC_TYPE_DATA[item.type]?.master;
  switch (item.type) {
    case 'frame':
      return item.hole_radius_ratio ? { holeRadiusRatio: item.hole_radius_ratio } : {};
    case 'nameplate': {
      const n = item.nine_slice;
      return n
        ? {
            nineSlice: {
              left: n.left,
              right: n.right,
              tile: n.tile,
              height: n.height,
              nameX: n.name_x,
              nameColour: n.name_colour,
            },
          }
        : {};
    }
    case 'emote_pack':
      return { stickers: (item.stickers ?? []).map((s) => ({ id: stickerId(s.id), labelZh: s.label_zh })) };
    case 'profile_background':
    case 'battle_background': {
      const out = {};
      if (item.safe_area) {
        const [l, r] = item.safe_area.x;
        const [t, b] = item.safe_area.y;
        out.safeArea = {
          top: round(t / master.height),
          bottom: round(1 - b / master.height),
          left: round(l / master.width),
          right: round(1 - r / master.width),
        };
      }
      if (item.type === 'battle_background' && item.quiet_band_y) {
        const [from, to] = item.quiet_band_y;
        out.quietBandY = { from: round(from / master.height), to: round(to / master.height) };
      }
      return out;
    }
    case 'vs_banner':
      // [x, y, radius] in master pixels; size is the slot's diameter as a share of the banner height (inferred)
      return item.avatar_slots
        ? {
            avatarSlots: item.avatar_slots.map(([x, y, r]) => ({
              x: round(x / master.width),
              y: round(y / master.height),
              size: round(Math.min(1, (2 * r) / master.height)),
            })),
          }
        : {};
    case 'answer_effect':
    case 'victory_animation': {
      const a = item.animation;
      if (!a) return {};
      const animation = {
        frames: a.frames,
        frameSize: a.frame_size,
        grid: { cols: a.grid[0], rows: a.grid[1] },
        fps: a.fps,
        durationMs: a.duration_ms,
      };
      if (item.type === 'victory_animation') animation.skippable = a.skippable !== false;
      return { animation };
    }
    // where the rope leaves each of the eight poses, as shares of one pose
    case 'tug_pet':
      return item.rope ? { rope: item.rope } : {};
    default:
      return {};
  }
}

/** `emote-pack-corgi-daily--happy` → `happy` (the registry allows a-z, 0-9 and _ up to 24). */
export function stickerId(artId) {
  const tail = artId.includes('--') ? artId.slice(artId.lastIndexOf('--') + 2) : artId;
  return tail
    .replace(/-/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 24);
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * What a run would do with each item, without touching the CMS. `read(path)` returns the bytes of a repo file or
 * null. Each entry: { artId, type, action: 'import' | 'skip', reason?, assetId?, master?, extras?, render? }.
 */
export function planImport(manifest, { read, masters = null, only = null } = {}) {
  const out = [];
  for (const item of manifest.items ?? []) {
    const base = { artId: item.id, type: item.type, name: item.name_zh ?? item.name_en ?? item.id };
    if (!COSMETIC_TYPES.includes(item.type)) {
      out.push({ ...base, action: 'skip', reason: `not a shop cosmetic (${item.type}); stays with the app content` });
      continue;
    }
    if (only && !only.includes(item.type)) {
      out.push({ ...base, action: 'skip', reason: 'type not selected (--only)' });
      continue;
    }
    const spec = COSMETIC_TYPE_DATA[item.type];
    const { width, height } = spec.master;
    let master = null;
    for (const ext of ['.png', '.webp']) {
      const p = masters ? join(masters, `${item.id}${ext}`) : null;
      const b = p ? read(p, { absolute: true }) : null;
      if (b) master = { path: p, bytes: b, sha256: sha256(b), filename: `${item.id}.master${ext}` };
      if (master) break;
    }
    if (!master)
      for (const f of Object.values(item.files ?? {}))
        if (f.width === width && f.height === height && ['.png', '.webp'].includes(extname(f.path))) {
          const b = read(f.path);
          if (!b) continue;
          if (sha256(b) !== f.sha256) {
            master = { problem: `${f.path} does not match its manifest sha256` };
            break;
          }
          master = { path: f.path, bytes: b, sha256: f.sha256, filename: `${item.id}.master${extname(f.path)}` };
          break;
        }
    if (!master || master.problem) {
      out.push({
        ...base,
        action: 'skip',
        reason:
          master?.problem ??
          `needs a raster master of ${width}×${height}; render ${item.master?.path ?? 'the SVG'} at that size into --masters`,
      });
      continue;
    }
    const extras = [];
    let missing = null;
    if (spec.extraSources === 'stickers')
      for (const s of item.stickers ?? []) {
        const f = Object.values(s.files ?? {}).find((x) => x.width === 512 && x.height === 512) ?? s.files?.full;
        const b = f ? read(f.path) : null;
        if (!b) missing = `sticker ${s.id} has no readable file`;
        else extras.push({ id: stickerId(s.id), bytes: b, sha256: sha256(b), filename: `${s.id}${extname(f.path)}` });
      }
    if (spec.extraSources === 'sprite') {
      const f = item.files?.sprite;
      const b = f ? read(f.path) : null;
      if (!b) missing = 'the sprite sheet is missing';
      else extras.push({ id: 'sprite', bytes: b, sha256: sha256(b), filename: `${item.id}.sprite${extname(f.path)}` });
    }
    if (missing) {
      out.push({ ...base, action: 'skip', reason: missing });
      continue;
    }
    out.push({
      ...base,
      action: 'import',
      assetId: assetIdFor(item),
      master,
      extras,
      render: renderFor(item),
      shop: {
        id: item.id,
        rarity: item.rarity ?? 'common',
        description: item.desc_zh ?? '',
        bundleItems: item.type === 'bundle' ? (item.contents ?? []) : [],
      },
    });
  }
  return out;
}

export const importKey = (assetId, role, sha) => `${KEY_PREFIX}:${assetId}:${role}:${sha}`;

/** A small Directus REST client. `fetcher` is injectable for tests. */
export function directusClient(url, token, fetcher = fetch) {
  const base = url.replace(/\/+$/, '');
  const call = async (method, path, body) => {
    const headers = { authorization: `Bearer ${token}` };
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetcher(`${base}${path}`, { method, headers, body: payload });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok)
      throw new Error(`${method} ${path} → ${res.status} ${json?.errors?.[0]?.message ?? text.slice(0, 200)}`);
    return json.data;
  };
  const q = (filter, fields) =>
    `filter=${encodeURIComponent(JSON.stringify(filter))}&fields=${encodeURIComponent(fields)}&limit=-1`;
  return {
    findFile: async (description) =>
      (await call('GET', `/files?${q({ description: { _eq: description } }, 'id,description')}`))?.[0] ?? null,
    upload: async (file, description) => {
      const form = new FormData();
      form.append('title', file.filename);
      form.append('description', description);
      form.append('file', new Blob([file.bytes]), file.filename);
      return call('POST', '/files', form);
    },
    rowsFor: async (assetId) =>
      call(
        'GET',
        `/items/ka_cosmetic_assets?${q({ asset_id: { _eq: assetId } }, 'id,version,status,source.id,source.description')}`,
      ),
    createRow: (row) => call('POST', '/items/ka_cosmetic_assets', row),
    shopItem: async (id) => (await call('GET', `/items/ka_shop_items?${q({ id: { _eq: id } }, 'id')}`))?.[0] ?? null,
    createShopItem: (row) => call('POST', '/items/ka_shop_items', row),
  };
}

/**
 * Runs a plan. With `dryRun` nothing is written; with a client it also reports what exists. Returns one result per
 * planned import: { artId, assetId, outcome: 'created' | 'exists' | 'would-create' | 'error', ... }.
 */
export async function runImport(
  plan,
  { client = null, dryRun = true, withShopItems = false, prices = {}, rightsRef = DEFAULT_RIGHTS_REF } = {},
) {
  const results = [];
  for (const p of plan) {
    if (p.action !== 'import') continue;
    const masterKey = importKey(p.assetId, 'master', p.master.sha256);
    try {
      let row = null;
      if (client) {
        const rows = (await client.rowsFor(p.assetId)) ?? [];
        row = rows.find((r) => r.source?.description === masterKey) ?? null;
      }
      const r = { artId: p.artId, assetId: p.assetId, type: p.type };
      if (row) r.outcome = 'exists';
      else if (dryRun) r.outcome = 'would-create';
      else {
        const fileId = async (file, role) => {
          const key = importKey(p.assetId, role, file.sha256);
          const found = await client.findFile(key);
          return found ? found.id : (await client.upload(file, key)).id;
        };
        const source = await fileId(p.master, 'master');
        const extra = [];
        for (const e of p.extras) extra.push({ id: e.id, file: await fileId(e, e.id) });
        row = await client.createRow({
          asset_id: p.assetId,
          type: p.type,
          name: p.name,
          source,
          ...(extra.length ? { extra_sources: extra } : {}),
          ...(Object.keys(p.render).length ? { render: p.render } : {}),
          rights_ref: rightsRef,
          min_app_version: COSMETIC_TYPE_DATA[p.type].minAppVersion,
        });
        r.outcome = 'created';
      }
      if (withShopItems) {
        const exists = client ? await client.shopItem(p.shop.id) : null;
        const price = prices[p.shop.id] ?? null;
        if (exists) r.shopItem = 'exists';
        else if (dryRun) r.shopItem = 'would-create';
        else {
          await client.createShopItem({
            id: p.shop.id,
            type: p.type,
            name: p.name,
            description: p.shop.description,
            rarity: p.shop.rarity,
            asset_id: p.assetId,
            status: 'draft',
            bundle_items: p.shop.bundleItems,
            // no price unless the Owner gave one; the asset version is linked after it is approved
            ...(price ? { currency: price.currency, price: price.price, price_version: 1 } : {}),
          });
          r.shopItem = 'created';
        }
      }
      results.push(r);
    } catch (e) {
      results.push({ artId: p.artId, assetId: p.assetId, type: p.type, outcome: 'error', error: e.message });
    }
  }
  return results;
}

function args(argv) {
  const o = {
    file: null,
    dryRun: false,
    withShopItems: false,
    prices: null,
    masters: null,
    only: null,
    rightsRef: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--with-shop-items') o.withShopItems = true;
    else if (a === '--json') o.json = true;
    else if (a === '--prices') o.prices = argv[++i];
    else if (a === '--masters') o.masters = argv[++i];
    else if (a === '--only') o.only = argv[++i].split(',');
    else if (a === '--rights-ref') o.rightsRef = argv[++i];
    else if (!a.startsWith('--')) o.file = a;
    else throw new Error(`unknown option ${a}`);
  }
  if (!o.file)
    throw new Error('usage: import.mjs <manifest.json> [--dry-run] [--with-shop-items] [--prices f] [--masters dir]');
  return o;
}

async function main() {
  const o = args(process.argv.slice(2));
  const manifestPath = resolve(o.file);
  const root = resolve(dirname(manifestPath), '..');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const read = (p, { absolute = false } = {}) => {
    const full = absolute ? resolve(p) : join(root, p);
    return existsSync(full) ? readFileSync(full) : null;
  };
  const plan = planImport(manifest, { read, masters: o.masters ? resolve(o.masters) : null, only: o.only });
  const url = process.env.DIRECTUS_URL;
  const token = process.env.DIRECTUS_TOKEN;
  if (!o.dryRun && (!url || !token)) throw new Error('DIRECTUS_URL and DIRECTUS_TOKEN are needed (or use --dry-run)');
  const client = url && token ? directusClient(url, token) : null;
  const prices = o.prices ? JSON.parse(readFileSync(resolve(o.prices), 'utf8')) : {};
  const results = await runImport(plan, {
    client,
    dryRun: o.dryRun,
    withShopItems: o.withShopItems,
    prices,
    rightsRef: o.rightsRef ?? DEFAULT_RIGHTS_REF,
  });
  const byArt = new Map(results.map((r) => [r.artId, r]));
  const lines = plan.map((p) => {
    const r = byArt.get(p.artId);
    return {
      artId: p.artId,
      type: p.type,
      assetId: p.assetId ?? null,
      outcome: r ? r.outcome : 'skipped',
      ...(r?.shopItem ? { shopItem: r.shopItem } : {}),
      ...(p.reason ? { reason: p.reason } : {}),
      ...(r?.error ? { error: r.error } : {}),
    };
  });
  const count = (k) => lines.filter((l) => l.outcome === k).length;
  const summary = {
    items: lines.length,
    mode: o.dryRun
      ? client
        ? 'dry-run (checked the CMS)'
        : 'dry-run (offline: nothing checked in the CMS)'
      : 'import',
    wouldCreate: count('would-create'),
    created: count('created'),
    exists: count('exists'),
    skipped: count('skipped'),
    errors: count('error'),
  };
  if (o.json) process.stdout.write(JSON.stringify({ summary, items: lines }, null, 2) + '\n');
  else {
    for (const l of lines)
      process.stdout.write(
        `${l.outcome.padEnd(12)} ${l.type.padEnd(24)} ${l.artId}${l.assetId && l.assetId !== l.artId ? ` → ${l.assetId}` : ''}${l.shopItem ? ` [shop item: ${l.shopItem}]` : ''}${l.reason ? `  (${l.reason})` : ''}${l.error ? `  ERROR ${l.error}` : ''}\n`,
      );
    process.stdout.write(`\n${JSON.stringify(summary)}\n`);
  }
  if (summary.errors) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  });
