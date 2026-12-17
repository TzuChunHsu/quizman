/**
 * Cosmetic revocation (ASSET-13, docs/COSMETIC_ASSETS.md §7): OWNER only at confirmation level, a preview of items,
 * owners, equipped and shared files, art gone at once in this worker (≤ 60 s elsewhere), unshared files archived before
 * they are deleted, purge by URL on the cosmetic CDN host only, ownership untouched, and unrevoke copies files back.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { COSMETIC_DEFAULT_CDN } from '@ka/shared';
import type { MediaStore } from '../src/deps';
import { syntheticManifest, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import { forgetRevoked } from '../src/services/cosmetic-art';
import type { CosmeticAssetVersion } from '../src/services/cosmetic-release';
import { ARCHIVE_PREFIX, cdnUrls, purgeUrls, syncRevokedStorage } from '../src/services/cosmetic-revoke';
import { COSMETIC_CACHE_CONTROL } from '../src/services/media';
import { ManifestZ, manifestHash, publish } from '../src/services/releases';
import { cosmeticVersion, shopItem } from './cosmetic-fixtures';
import { SECRETS, call, idemKey, setup, signedCall, token, uid, type Harness } from './helpers';

type Obj = { bytes: Uint8Array; contentType: string; cacheControl?: string };
const memoryStore = (objects: Map<string, Obj>, o: { corrupt?: boolean } = {}): MediaStore => ({
  async get(key) {
    const v = objects.get(key);
    if (!v) return null;
    return { body: o.corrupt ? new Uint8Array([1, 2, 3]) : v.bytes, contentType: v.contentType };
  },
  async putIfAbsent(key, bytes, contentType, cacheControl) {
    if (objects.has(key)) return false;
    objects.set(key, { bytes, contentType, ...(cacheControl ? { cacheControl } : {}) });
    return true;
  },
  async head(key) {
    return objects.has(key);
  },
  async delete(key) {
    objects.delete(key);
  },
});

const bytesOf = (s: string) => new TextEncoder().encode(`webp-bytes:${s}`);
const shaOf = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** A version whose file hashes are the real hashes of bytes we put in the cosmetic store. */
function realVersion(assetId: string, seeds: Record<string, string>): CosmeticAssetVersion {
  const v = cosmeticVersion('avatar', assetId, { render: {} });
  for (const [variant, seed] of Object.entries(seeds))
    v.files[variant] = { ...v.files[variant]!, sha256: shaOf(bytesOf(seed)) };
  return v;
}

let h: Harness;
const cosmetic = new Map<string, Obj>();
const media = new Map<string, Obj>();
const owner = uid();
const ops = uid();
const purgeCalls: { url: string; body: { files: string[] }; auth: string | null }[] = [];

// a shares its icon with b; thumb and full are its own
const a = realVersion('avatar-revoke-a', { icon: 'shared-icon', thumb: 'a-thumb', full: 'a-full' });
const b = realVersion('avatar-revoke-b', { icon: 'shared-icon', thumb: 'b-thumb', full: 'b-full' });
const seeds = ['shared-icon', 'a-thumb', 'a-full', 'b-thumb', 'b-full'];
const sha = (seed: string) => shaOf(bytesOf(seed));

async function release() {
  const base = syntheticManifest({ releaseId: 'r-revoke-1', seq: 1, seed: 'revoke' }) as Record<string, unknown>;
  const manifest = ManifestZ.parse({
    ...base,
    config: { ...TEST_CONFIG_LAYER, flags: { ...TEST_CONFIG_LAYER.flags, cosmeticAssets: true } },
    shopItems: [
      shopItem('av-a', 'avatar', 'avatar-revoke-a', { assetVersionId: a.assetVersionId, sort: 1 }),
      shopItem('av-b', 'avatar', 'avatar-revoke-b', { assetVersionId: b.assetVersionId, sort: 2 }),
    ],
    cosmeticAssets: [a, b],
  });
  const r = await publish(
    h.api,
    { manifest, manifestHash: await manifestHash(manifest) },
    {
      poolGate: 'warn',
      activate: { expectedActive: null },
      actor: 'test',
      now: h.clock.now(),
      cosmeticStore: null,
      requireCosmeticFiles: false,
    },
  );
  expect(r.status).toBe('VERIFIED');
  clearConfigCache();
}

const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'rights complaint (test)', params: {}, idempotencyKey: idemKey('rev'), ...b },
    SECRETS.publishSigning,
  );
const confirm = (requestId: string, phrase: string) =>
  signedCall(
    h,
    'POST',
    `/internal/admin/actions/${requestId}/owner`,
    { owner, decision: 'CONFIRM', phrase },
    SECRETS.publishSigning,
  );
async function run(action: string, targetId: string) {
  const r = await act({ action, targetId, requestedBy: owner });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  expect(r.body.data.status).toBe('AWAITING_CONFIRMATION');
  const done = await confirm(r.body.data.requestId, r.body.data.result.confirmPhrase);
  expect(done.status, JSON.stringify(done.body.error)).toBe(200);
  expect(done.body.data.status).toBe('EXECUTED');
  return { request: r.body.data, result: done.body.data.result };
}

let tok: string;
let playerId: string;
const art = async (itemId: string) =>
  (
    await call(h, 'GET', '/v1/shop/catalog?limit=50', { token: tok, headers: { 'X-Client-Version': '1.0.0' } })
  ).body.data.items.find((i: { itemId: string }) => i.itemId === itemId).art;

beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    purgeCalls.push({
      url,
      body: JSON.parse(String(init.body)),
      auth: new Headers(init.headers).get('authorization'),
    });
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  });
  h = await setup('cosmetic_revoke', {
    overrides: {
      operatingMode: 'SINGLE_OWNER',
      cosmeticStore: memoryStore(cosmetic),
      mediaStore: memoryStore(media),
      cdnPurge: { zoneId: 'zone-test', token: 'purge-token-test' },
    },
  });
  for (const s of seeds) cosmetic.set(`${sha(s)}.webp`, { bytes: bytesOf(s), contentType: 'image/webp' });
  await release();
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops}, 'OPS')`;
  playerId = uid();
  tok = await token(h, playerId);
  await call(h, 'GET', '/v1/me', { token: tok });
  await h.api`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${playerId}, 'av-a', 'REWARD')`;
  await h.api`INSERT INTO economy.equipment (user_id, slot, item_id) VALUES (${playerId}, 'avatar', 'av-a')`;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await h?.close();
});

describe('cosmetic_revoke / cosmetic_unrevoke', () => {
  it('only the Owner may ask', async () => {
    const r = await act({ action: 'cosmetic_revoke', targetId: a.assetVersionId, requestedBy: ops });
    expect(r.status).toBe(403);
    const bad = await act({ action: 'cosmetic_revoke', targetId: 'not-a-version', requestedBy: owner });
    expect(bad.body.error?.code).toBe('VALIDATION_FAILED');
  });

  it('previews what it touches and changes nothing before the confirmation', async () => {
    const r = await act({ action: 'cosmetic_revoke', targetId: a.assetVersionId, requestedBy: owner });
    expect(r.body.data.result.tier).toBe('CONFIRM');
    expect(r.body.data.result.preview.params).toMatchObject({
      assetVersionId: a.assetVersionId,
      assetId: 'avatar-revoke-a',
      items: 'av-a',
      owners: 1,
      equipped: 1,
      files: 3,
      sharedFiles: 1,
    });
    expect(await art('av-a')).toBeDefined();
    expect(cosmetic.size).toBe(seeds.length);
    // leave it unconfirmed: cancel so the real run below is not a duplicate
    const c = await signedCall(
      h,
      'POST',
      `/internal/admin/actions/${r.body.data.requestId}/owner`,
      { owner, decision: 'CANCEL' },
      SECRETS.publishSigning,
    );
    expect(c.status).toBe(200);
  });

  it('revoke: art stops, unshared files are archived then deleted and purged by URL, ownership stays', async () => {
    purgeCalls.length = 0;
    const { result } = await run('cosmetic_revoke', a.assetVersionId);
    expect(result.cosmeticRevocation).toMatchObject({ assetVersionId: a.assetVersionId, action: 'REVOKE' });
    const own = [sha('a-thumb'), sha('a-full')].sort();
    expect(result.storage).toMatchObject({
      state: 'REVOKED',
      complete: true,
      kept: [sha('shared-icon')],
      purged: true,
    });
    expect([...result.storage.moved].sort()).toEqual(own);
    // the shared icon stays for b; a's own files are only in the archive now, byte for byte
    expect(cosmetic.has(`${sha('shared-icon')}.webp`)).toBe(true);
    for (const h0 of own) {
      expect(cosmetic.has(`${h0}.webp`)).toBe(false);
      expect(shaOf(media.get(`${ARCHIVE_PREFIX}${h0}.webp`)!.bytes)).toBe(h0);
    }
    // purge: one call, only those URLs, only on the cosmetic CDN host
    expect(purgeCalls).toHaveLength(1);
    expect(purgeCalls[0]!.url).toBe('https://api.cloudflare.com/client/v4/zones/zone-test/purge_cache');
    expect(purgeCalls[0]!.auth).toBe('Bearer purge-token-test');
    expect([...purgeCalls[0]!.body.files].sort()).toEqual(own.map((x) => `${COSMETIC_DEFAULT_CDN}/${x}.webp`).sort());
    // this worker forgot its cached set: art is gone at once; b is untouched
    expect(await art('av-a')).toBeUndefined();
    expect(await art('av-b')).toBeDefined();
    // ownership and equipment never change
    expect(await h.api`SELECT item_id FROM economy.inventory WHERE user_id = ${playerId}`).toEqual([
      { item_id: 'av-a' },
    ]);
    expect(await h.api`SELECT item_id FROM economy.equipment WHERE user_id = ${playerId}`).toEqual([
      { item_id: 'av-a' },
    ]);
    const audits = await h.api<{ action: string }[]>`
      SELECT action FROM ops.audit_log WHERE target = ${a.assetVersionId} ORDER BY id`;
    expect(audits.map((x) => x.action)).toEqual(
      expect.arrayContaining(['request:cosmetic_revoke', 'execute:cosmetic_revoke', 'cosmetic.storage']),
    );
  });

  it('refuses a second revoke and an unrevoke of a version that is not revoked', async () => {
    const again = await act({ action: 'cosmetic_revoke', targetId: a.assetVersionId, requestedBy: owner });
    expect(again.body.error?.code).toBe('INVALID_STATE');
    const notRevoked = await act({ action: 'cosmetic_unrevoke', targetId: b.assetVersionId, requestedBy: owner });
    expect(notRevoked.body.error?.code).toBe('INVALID_STATE');
  });

  it('the storage sync runs again safely (Owner only) and changes nothing more', async () => {
    const no = await signedCall(
      h,
      'POST',
      '/internal/admin/cosmetics/storage-sync',
      { assetVersionId: a.assetVersionId, staffId: ops },
      SECRETS.publishSigning,
    );
    expect(no.status).toBe(403);
    const before = new Set(cosmetic.keys());
    const yes = await signedCall(
      h,
      'POST',
      '/internal/admin/cosmetics/storage-sync',
      { assetVersionId: a.assetVersionId, staffId: owner },
      SECRETS.publishSigning,
    );
    expect(yes.status).toBe(200);
    expect(yes.body.data).toMatchObject({ state: 'REVOKED', complete: true });
    expect(new Set(cosmetic.keys())).toEqual(before);
  });

  it('unrevoke copies the archived files back and the art returns', async () => {
    const { result } = await run('cosmetic_unrevoke', a.assetVersionId);
    expect(result.cosmeticRevocation.action).toBe('UNREVOKE');
    expect(result.storage).toMatchObject({ state: 'ACTIVE', complete: true });
    for (const s of ['a-thumb', 'a-full'])
      expect(cosmetic.get(`${sha(s)}.webp`)).toMatchObject({ cacheControl: COSMETIC_CACHE_CONTROL });
    expect(await art('av-a')).toBeDefined();
  });

  it('a shared file whose other user is revoked too is archived on the second revoke', async () => {
    await run('cosmetic_revoke', b.assetVersionId); // a is active again, so the icon stays
    expect(cosmetic.has(`${sha('shared-icon')}.webp`)).toBe(true);
    await run('cosmetic_revoke', a.assetVersionId); // now nothing else uses it
    expect(cosmetic.has(`${sha('shared-icon')}.webp`)).toBe(false);
    expect(media.has(`${ARCHIVE_PREFIX}${sha('shared-icon')}.webp`)).toBe(true);
    await run('cosmetic_unrevoke', a.assetVersionId);
    await run('cosmetic_unrevoke', b.assetVersionId);
    for (const s of seeds) expect(cosmetic.has(`${sha(s)}.webp`)).toBe(true);
  });
});

describe('storage safety', () => {
  it('without both buckets nothing is deleted', async () => {
    await h.api`INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
      VALUES (${b.assetVersionId}, 'REVOKE', 'no buckets (test)', 'test')`;
    forgetRevoked(h.api);
    const r = await syncRevokedStorage(
      h.api,
      { cosmetic: null, media: null },
      { cdnBase: COSMETIC_DEFAULT_CDN, purge: null },
      b.assetVersionId,
    );
    expect(r).toMatchObject({ state: 'REVOKED', complete: false, moved: [] });
    for (const s of seeds) expect(cosmetic.has(`${sha(s)}.webp`)).toBe(true);
  });

  it('an archive copy that does not match is never followed by a delete', async () => {
    const r = await syncRevokedStorage(
      h.api,
      { cosmetic: memoryStore(cosmetic), media: memoryStore(new Map(), { corrupt: true }) },
      { cdnBase: COSMETIC_DEFAULT_CDN, purge: null },
      b.assetVersionId,
    );
    expect(r.complete).toBe(false);
    expect(r.moved).toEqual([]);
    for (const s of seeds) expect(cosmetic.has(`${sha(s)}.webp`)).toBe(true);
    await h.api`INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
      VALUES (${b.assetVersionId}, 'UNREVOKE', 'restore (test)', 'test')`;
  });

  it('URLs and purges stay on the cosmetic CDN host', async () => {
    expect(cdnUrls('https://songla.codegi.org', ['a'.repeat(64)])).toEqual([]);
    expect(cdnUrls('http://quizman-cdn.codegi.org', ['a'.repeat(64)])).toEqual([]);
    expect(cdnUrls(COSMETIC_DEFAULT_CDN, ['a'.repeat(64)])).toEqual([`${COSMETIC_DEFAULT_CDN}/${'a'.repeat(64)}.webp`]);
    const fetcher = vi.fn();
    const r = await purgeUrls({ zoneId: 'z', token: 't' }, ['https://songla.codegi.org/x.webp'], fetcher);
    expect(r.ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
