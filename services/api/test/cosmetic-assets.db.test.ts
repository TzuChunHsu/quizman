/**
 * Cosmetic asset versions (ASSET-04, migration 0056, ADR 0029). Versions and revocations are append-only for the
 * runtime role: ka_api may read and insert, never update or delete, and the immutability trigger stops even the
 * table owner. content.cosmetic_revoked_now follows the latest REVOKE / UNREVOKE row per version.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { publishSynthetic, setup, type Harness } from './helpers';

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
