/**
 * Cosmetic asset versions (ASSET-04, migration 0056, ADR 0029). Versions and revocations are append-only for the
 * runtime role: ka_api may read and insert, never update or delete, and the immutability trigger stops even the
 * table owner. content.cosmetic_revoked_now follows the latest REVOKE / UNREVOKE row per version.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COSMETIC_TYPE_DATA } from '@ka/shared';
import type { MediaStore } from '../src/deps';
import { syntheticManifest } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import type { CosmeticAssetVersion } from '../src/services/cosmetic-release';
import { ManifestZ, manifestHash, publish } from '../src/services/releases';
import { cosmeticVersion, shopItem } from './cosmetic-fixtures';
import { publishSynthetic, SECRETS, setup, signedCall, uid, type Harness } from './helpers';

let h: Harness;
const releaseId = 'r-cosmetic-assets-1';
const files = {
  icon: { sha256: 'a'.repeat(64), width: 96, height: 96, bytes: 2466 },
};

async function insertVersion(id = randomUUID(), assetId = 'avatar-corgi-classic', version = 1) {
  await h.api`
    INSERT INTO content.cosmetic_asset_versions
      (asset_version_id, asset_id, version, item_type, files, render, min_app_version, rights_ref, first_release_id)
    VALUES (${id}, ${assetId}, ${version}, 'avatar', ${h.api.json(files)}, ${h.api.json({})}, '0.1.0',
      'art/LICENSES.md#corgi', ${releaseId})`;
  return id;
}

beforeAll(async () => {
  h = await setup('cosmetic-assets');
  await publishSynthetic(h, { releaseId, seq: 1 }, null);
});
afterAll(async () => h?.close());

describe('content.cosmetic_asset_versions (ASSET-04)', () => {
  it('lets the API insert and read a version but never change or delete it', async () => {
    const id = await insertVersion();
    const [row] = await h.api<{ asset_id: string; version: number }[]>`
      SELECT asset_id, version FROM content.cosmetic_asset_versions WHERE asset_version_id = ${id}`;
    expect(row).toEqual({ asset_id: 'avatar-corgi-classic', version: 1 });

    await expect(
      h.api`UPDATE content.cosmetic_asset_versions SET rights_ref = 'x' WHERE asset_version_id = ${id}`,
    ).rejects.toThrow(/permission denied/);
    await expect(h.api`DELETE FROM content.cosmetic_asset_versions WHERE asset_version_id = ${id}`).rejects.toThrow(
      /permission denied/,
    );
    // the trigger holds even for the owner role
    await expect(
      h.admin`UPDATE content.cosmetic_asset_versions SET rights_ref = 'x' WHERE asset_version_id = ${id}`,
    ).rejects.toThrow(/immutable|append-only|not allowed/i);
    await expect(h.admin`DELETE FROM content.cosmetic_asset_versions WHERE asset_version_id = ${id}`).rejects.toThrow(
      /immutable|append-only|not allowed/i,
    );
  });

  it('rejects a duplicate version number, a type prefix mismatch and an empty file list', async () => {
    await insertVersion(randomUUID(), 'avatar-dup', 1);
    await expect(insertVersion(randomUUID(), 'avatar-dup', 1)).rejects.toThrow(/duplicate key/);
    await expect(
      h.api`
        INSERT INTO content.cosmetic_asset_versions
          (asset_version_id, asset_id, version, item_type, files, min_app_version, rights_ref, first_release_id)
        VALUES (${randomUUID()}, 'frame-wrong', 1, 'avatar', ${h.api.json(files)}, '0.1.0', 'r', ${releaseId})`,
    ).rejects.toThrow(/check constraint/);
    await expect(
      h.api`
        INSERT INTO content.cosmetic_asset_versions
          (asset_version_id, asset_id, version, item_type, files, min_app_version, rights_ref, first_release_id)
        VALUES (${randomUUID()}, 'avatar-empty', 1, 'avatar', ${h.api.json({})}, '0.1.0', 'r', ${releaseId})`,
    ).rejects.toThrow(/check constraint/);
  });
});

describe('content.cosmetic_revocations and cosmetic_revoked_now (ASSET-04)', () => {
  it('lists a version as revoked until a later UNREVOKE row, and the log cannot be edited', async () => {
    const id = await insertVersion(randomUUID(), 'avatar-revoke-me', 1);
    const revoked = async () =>
      (
        await h.api<{ asset_version_id: string }[]>`
          SELECT asset_version_id FROM content.cosmetic_revoked_now WHERE asset_version_id = ${id}`
      ).length;
    expect(await revoked()).toBe(0);
    await h.api`
      INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
      VALUES (${id}, 'REVOKE', '權利人申訴', 'owner')`;
    expect(await revoked()).toBe(1);
    await h.api`
      INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
      VALUES (${id}, 'UNREVOKE', '申訴撤回', 'owner')`;
    expect(await revoked()).toBe(0);

    await expect(h.api`UPDATE content.cosmetic_revocations SET reason = 'x'`).rejects.toThrow(/permission denied/);
    await expect(h.admin`DELETE FROM content.cosmetic_revocations`).rejects.toThrow(
      /immutable|append-only|not allowed/i,
    );
  });

  it('keeps row level security forced and links release items to a version', async () => {
    const rows = await h.admin<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'content' AND c.relname IN ('cosmetic_asset_versions', 'cosmetic_revocations')
      ORDER BY c.relname`;
    expect(rows).toEqual([
      { relname: 'cosmetic_asset_versions', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'cosmetic_revocations', relrowsecurity: true, relforcerowsecurity: true },
    ]);
    const [col] = await h.admin<{ data_type: string }[]>`
      SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'content' AND table_name = 'release_shop_items' AND column_name = 'asset_version_id'`;
    expect(col?.data_type).toBe('uuid');
  });
});

describe('publishing cosmetic art (ASSET-05)', () => {
  let active = releaseId;
  let seq = 1;
  const bucket = new Set<string>();
  const store: MediaStore = {
    async get() {
      return null;
    },
    async head(key) {
      return bucket.has(key);
    },
  };
  const upload = (v: CosmeticAssetVersion) => {
    for (const f of Object.values(v.files)) bucket.add(`${f.sha256}.webp`);
  };

  function body(versions: CosmeticAssetVersion[], items: ReturnType<typeof shopItem>[]) {
    seq++;
    const manifest = ManifestZ.parse({
      ...(syntheticManifest({ releaseId: `r-cosmetic-${seq}`, seq, seed: releaseId }) as Record<string, unknown>),
      shopItems: items,
      ...(versions.length ? { cosmeticAssets: versions } : {}),
    });
    return manifest;
  }

  async function release(
    versions: CosmeticAssetVersion[],
    items: ReturnType<typeof shopItem>[],
    o: { requireFiles?: boolean; withStore?: boolean } = {},
  ) {
    const manifest = body(versions, items);
    const r = await publish(
      h.api,
      { manifest, manifestHash: await manifestHash(manifest) },
      {
        poolGate: 'warn',
        activate: { expectedActive: active },
        actor: 'test',
        now: h.clock.now(),
        cosmeticStore: o.withStore === false ? null : store,
        requireCosmeticFiles: o.requireFiles ?? true,
      },
    );
    clearConfigCache();
    active = manifest.releaseId;
    return r;
  }

  const rejected = async (p: Promise<unknown>) => {
    const e = (await p.then(
      () => null,
      (err: unknown) => err,
    )) as { code?: string; details?: { errors?: string[] } } | null;
    expect(e?.code).toBe('VALIDATION_FAILED');
    seq--; // the release was not stored, so its seq can be reused
    return e!.details!.errors!;
  };

  it('stores new versions and links the release items to them', async () => {
    const v = cosmeticVersion('avatar', 'avatar-shiba');
    upload(v);
    const r = await release(
      [v],
      [shopItem('av-shiba', 'avatar', 'avatar-shiba', { assetVersionId: v.assetVersionId })],
    );
    expect(r.status).toBe('VERIFIED');
    const [item] = await h.api<{ asset_version_id: string }[]>`
      SELECT asset_version_id FROM content.release_shop_items WHERE release_id = ${active} AND item_id = 'av-shiba'`;
    expect(item?.asset_version_id).toBe(v.assetVersionId);
    const [stored] = await h.api<{ first_release_id: string }[]>`
      SELECT first_release_id FROM content.cosmetic_asset_versions WHERE asset_version_id = ${v.assetVersionId}`;
    expect(stored?.first_release_id).toBe(active);

    // the next release carries the same version unchanged: nothing new is stored
    const again = await release(
      [v],
      [shopItem('av-shiba', 'avatar', 'avatar-shiba', { assetVersionId: v.assetVersionId })],
    );
    expect(again.status).toBe('VERIFIED');
    const [count] = await h.api<{ n: number }[]>`
      SELECT count(*)::int AS n FROM content.cosmetic_asset_versions WHERE asset_id = 'avatar-shiba'`;
    expect(count?.n).toBe(1);
  });

  it('refuses a stored version id with different content, and a reused version number', async () => {
    const v = cosmeticVersion('avatar', 'avatar-akita');
    upload(v);
    await release([v], [shopItem('av-akita', 'avatar', 'avatar-akita', { assetVersionId: v.assetVersionId })]);
    const changed = { ...v, rightsRef: 'art/LICENSES.md#other' };
    expect(
      await rejected(
        release([changed], [shopItem('av-akita', 'avatar', 'avatar-akita', { assetVersionId: v.assetVersionId })]),
      ),
    ).toEqual(['cosmetic avatar-akita v1: already stored with different content']);
    const sameNumber = cosmeticVersion('avatar', 'avatar-akita');
    upload(sameNumber);
    expect(
      await rejected(
        release(
          [sameNumber],
          [shopItem('av-akita', 'avatar', 'avatar-akita', { assetVersionId: sameNumber.assetVersionId })],
        ),
      ),
    ).toEqual(['cosmetic avatar-akita v1: version number already used']);
  });

  it('refuses files missing from the cosmetic bucket in staging and production, and warns elsewhere', async () => {
    const v = cosmeticVersion('avatar', 'avatar-missing');
    const items = [shopItem('av-missing', 'avatar', 'avatar-missing', { assetVersionId: v.assetVersionId })];
    const errors = await rejected(release([v], items));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^cosmetic files missing from storage: [0-9a-f]{64}/);
    expect(await rejected(release([v], items, { withStore: false }))).toEqual([
      'cosmetic storage is not configured; files were not checked',
    ]);
    const dev = await release([v], items, { requireFiles: false });
    expect(dev.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/^cosmetic files missing from storage/)]),
    );
  });

  it('refuses a revoked version on sale but keeps it for owners as not for sale', async () => {
    const v = cosmeticVersion('avatar', 'avatar-revoked');
    upload(v);
    const item = (o: Record<string, unknown> = {}) =>
      shopItem('av-revoked', 'avatar', 'avatar-revoked', { assetVersionId: v.assetVersionId, ...o });
    await release([v], [item()]);
    await h.api`
      INSERT INTO content.cosmetic_revocations (asset_version_id, action, reason, actor)
      VALUES (${v.assetVersionId}, 'REVOKE', '權利人申訴', 'owner')`;
    expect(await rejected(release([v], [item()]))).toEqual([
      'shop av-revoked: its art is revoked and cannot be on sale',
    ]);
    const off = await release([v], [item({ availableTo: '2026-01-01T00:00:00Z' })]);
    expect(off.status).toBe('VERIFIED');
  });

  it('previews owned art changes with owner counts and marks the release high-risk', async () => {
    const v1 = cosmeticVersion('avatar', 'avatar-husky');
    upload(v1);
    await release([v1], [shopItem('av-husky', 'avatar', 'avatar-husky', { assetVersionId: v1.assetVersionId })]);
    for (const owner of [uid(), uid()])
      await h.admin`
        INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${owner}, 'av-husky', 'REWARD')`;
    // a deleted account still has its inventory row during the grace period, but is not counted as an owner
    const gone = uid();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest, deleted_at)
                  VALUES (${gone}, 'p', ${`g${gone.slice(0, 8)}`}, false, now())`;
    await h.admin`INSERT INTO economy.inventory (user_id, item_id, source) VALUES (${gone}, 'av-husky', 'REWARD')`;
    const v2 = cosmeticVersion('avatar', 'avatar-husky', { version: 2 });
    upload(v2);
    const manifest = body(
      [v1, v2],
      [shopItem('av-husky', 'avatar', 'avatar-husky', { assetVersionId: v2.assetVersionId })],
    );
    seq--;
    const r = await signedCall(h, 'POST', '/internal/releases/validate', { manifest }, SECRETS.publishSigning);
    expect(r.status).toBe(200);
    expect(r.body.data.ok).toBe(true);
    expect(r.body.data.cosmetics).toMatchObject({
      newVersions: [{ assetVersionId: v2.assetVersionId, assetId: 'avatar-husky', version: 2, type: 'avatar' }],
      ownedArtChanges: [{ itemId: 'av-husky', from: v1.assetVersionId, to: v2.assetVersionId, owners: 2 }],
      highRisk: true,
    });
    expect(r.body.data.cosmetics.downloadBytes.list).toBeGreaterThan(0);
    expect(r.body.data.warnings).toContain(
      'shop av-husky: art changes for 2 owner(s); this release needs the high-risk approval',
    );
  });

  it('reports cosmetic errors separately so the CMS can refuse to send the release to review', async () => {
    const plate = cosmeticVersion('profile_background', 'profile_background-cms');
    upload(plate);
    const manifest = body(
      [plate],
      [
        shopItem('bg-cms', 'profile_background', 'profile_background-cms', {
          assetVersionId: plate.assetVersionId,
        }),
      ],
    );
    seq--;
    // every type is drawn by the app now (operations-ready §5); pretend backgrounds are not, to keep the rule covered
    const data = COSMETIC_TYPE_DATA.profile_background as { renderedByClient: boolean };
    data.renderedByClient = false;
    const r = await signedCall(h, 'POST', '/internal/releases/validate', { manifest }, SECRETS.publishSigning).finally(
      () => {
        data.renderedByClient = true;
      },
    );
    expect(r.status).toBe(200);
    expect(r.body.data.ok).toBe(false);
    expect(r.body.data.cosmeticErrors).toEqual([
      'shop bg-cms: profile_background items cannot be sold yet (the app does not draw this type); list it as not for sale',
    ]);
    const clean = body([], [shopItem('av-clean', 'avatar', 'avatar-clean')]);
    seq--;
    const ok = await signedCall(h, 'POST', '/internal/releases/validate', { manifest: clean }, SECRETS.publishSigning);
    expect(ok.body.data.cosmeticErrors).toEqual([]);
  });
});
