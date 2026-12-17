/**
 * Cosmetic art upload (ASSET-03, ADR 0029): purpose `cosmetic` writes only to the public cosmetic bucket with the
 * immutable cache header, after checking the file against the registry variant. Question media never lands there.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaStore } from '../src/deps';
import { COSMETIC_CACHE_CONTROL } from '../src/services/media';
import { SECRETS, setup, signedCall, uid, type Harness } from './helpers';

type Obj = { bytes: Uint8Array; contentType: string; cacheControl?: string };
const memoryStore = (objects: Map<string, Obj>): MediaStore => ({
  async get(key) {
    const o = objects.get(key);
    return o ? { body: o.bytes, contentType: o.contentType } : null;
  },
  async putIfAbsent(key, bytes, contentType, cacheControl) {
    if (objects.has(key)) return false;
    objects.set(key, { bytes, contentType, ...(cacheControl ? { cacheControl } : {}) });
    return true;
  },
  async head(key) {
    return objects.has(key);
  },
});

let h: Harness;
const media = new Map<string, Obj>();
const cosmetic = new Map<string, Obj>();
const editor = uid();
const fx = (n: string) => readFileSync(join(__dirname, 'fixtures/media', n));
const b64 = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64');
const upload = (input: Record<string, unknown>, target: Harness = h) =>
  signedCall(target, 'POST', '/internal/media', { editedBy: editor, ...input }, SECRETS.publishSigning);

beforeAll(async () => {
  h = await setup('cosmetic-media', {
    overrides: { mediaStore: memoryStore(media), cosmeticStore: memoryStore(cosmetic) },
  });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${editor}, 'CONTENT')`;
});
afterAll(async () => h?.close());

describe('POST /internal/media with purpose cosmetic', () => {
  it('stores a registry-sized file in the cosmetic bucket only, immutably cached and audited', async () => {
    const file = fx('cosmetic-avatar-icon.webp');
    const sha = createHash('sha256').update(file).digest('hex');
    const r = await upload({ dataBase64: b64(file), purpose: 'cosmetic', type: 'avatar', variant: 'icon' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ objectKey: `${sha}.webp`, sha256: sha, width: 96, height: 96, created: true });
    expect(cosmetic.get(`${sha}.webp`)).toMatchObject({
      contentType: 'image/webp',
      cacheControl: COSMETIC_CACHE_CONTROL,
    });
    expect(media.has(`${sha}.webp`)).toBe(false);

    const again = await upload({ dataBase64: b64(file), purpose: 'cosmetic', type: 'avatar', variant: 'icon' });
    expect(again.body.data).toMatchObject({ objectKey: `${sha}.webp`, created: false });
    const audit = await h.admin<{ action: string; detail: { type: string; variant: string; created: boolean } }[]>`
      SELECT action, detail FROM ops.audit_log WHERE target = ${`${sha}.webp`} ORDER BY id`;
    expect(audit.map((a) => [a.action, a.detail.type, a.detail.variant, a.detail.created])).toEqual([
      ['cosmetic.upload', 'avatar', 'icon', true],
      ['cosmetic.upload', 'avatar', 'icon', false],
    ]);
  });

  it('never puts question media in the cosmetic bucket', async () => {
    const before = cosmetic.size;
    const r = await upload({ dataBase64: b64(fx('cover-lossy.webp')) });
    expect(r.status).toBe(200);
    expect(media.size).toBe(1);
    expect(cosmetic.size).toBe(before);
    expect((await upload({ dataBase64: b64(fx('cover-lossy.webp')), type: 'avatar' })).body.error?.code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('checks the size and byte limit against the registry, not the request', async () => {
    const file = b64(fx('cosmetic-avatar-icon.webp'));
    const wrongSize = await upload({ dataBase64: file, purpose: 'cosmetic', type: 'avatar', variant: 'thumb' });
    expect(wrongSize.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'cosmetic file has the wrong size',
    });
    const oversize = await upload({
      dataBase64: b64(fx('cosmetic-avatar-icon-oversize.webp')),
      purpose: 'cosmetic',
      type: 'avatar',
      variant: 'icon',
    });
    expect(oversize.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'cosmetic file exceeds its size limit',
    });
    for (const bad of [{ type: 'dragon', variant: 'icon' }, { type: 'avatar', variant: 'huge' }, { type: 'avatar' }])
      expect(
        (await upload({ dataBase64: file, purpose: 'cosmetic', ...bad })).body.error?.code,
        JSON.stringify(bad),
      ).toBe('VALIDATION_FAILED');
  });

  it('answers MEDIA_UNAVAILABLE without the cosmetic binding and still serves question media', async () => {
    const bare = await setup('cosmetic-media-off', { overrides: { mediaStore: memoryStore(new Map()) } });
    try {
      await bare.admin`INSERT INTO ops.staff (user_id, role) VALUES (${editor}, 'CONTENT')`;
      const r = await upload(
        { dataBase64: b64(fx('cosmetic-avatar-icon.webp')), purpose: 'cosmetic', type: 'avatar', variant: 'icon' },
        bare,
      );
      expect(r.body.error?.code).toBe('MEDIA_UNAVAILABLE');
      expect((await upload({ dataBase64: b64(fx('cover-lossy.webp')) }, bare)).status).toBe(200);
    } finally {
      await bare.close();
    }
  });
});
