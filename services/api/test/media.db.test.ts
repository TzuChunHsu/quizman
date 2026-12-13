/**
 * CMS media upload (NEW-TOPIC-02): Directus sends the WebP it cropped over the signed internal API; the API checks
 * the file and the uploader and stores it under its SHA-256. Nothing reaches players until a release uses it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MediaStore } from '../src/deps';
import { signedMediaUrl } from '../src/services/content';
import { MEDIA_MAX_BYTES } from '../src/services/media';
import { SECRETS, setup, signedCall, uid, type Harness } from './helpers';

let h: Harness;
const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
let reads = 0;
const signer = { baseUrl: 'http://localhost', secret: SECRETS.publishSigning, ttlMs: 10_000 };
const store: MediaStore = {
  async get(key) {
    reads++;
    const o = objects.get(key);
    return o ? { body: o.bytes, contentType: o.contentType } : null;
  },
  async putIfAbsent(key, bytes, contentType) {
    if (objects.has(key)) return false;
    objects.set(key, { bytes, contentType });
    return true;
  },
};
const content = uid();
const support = uid();
const retired = uid();
const fx = (n: string) => readFileSync(join(__dirname, 'fixtures/media', n));
const b64 = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64');

beforeAll(async () => {
  h = await setup('media', { overrides: { mediaStore: store, media: signer } });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${content}, 'CONTENT'), (${support}, 'SUPPORT')`;
  await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${retired}, 'OPS', false)`;
});
afterAll(async () => h?.close());

const upload = (editedBy: string, dataBase64: string, secret = SECRETS.publishSigning) =>
  signedCall(h, 'POST', '/internal/media', { editedBy, dataBase64 }, secret);

describe('POST /internal/media', () => {
  it('stores a WebP under its hash, idempotently, and audits the upload', async () => {
    const file = fx('cover-lossy.webp');
    const sha = createHash('sha256').update(file).digest('hex');
    const r = await upload(content, b64(file));
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({
      objectKey: `${sha}.webp`,
      sha256: sha,
      mime: 'image/webp',
      width: 1280,
      height: 720,
      bytes: file.length,
      created: true,
    });
    expect(objects.get(`${sha}.webp`)?.contentType).toBe('image/webp');
    expect(Buffer.from(objects.get(`${sha}.webp`)!.bytes).equals(file)).toBe(true);

    const again = await upload(content, b64(file));
    expect(reads).toBe(0);
    expect(again.body.data).toMatchObject({ objectKey: `${sha}.webp`, created: false });
    const audit = await h.admin<{ actor: string; actor_role: string }[]>`
      SELECT actor, actor_role FROM ops.audit_log WHERE action = 'media.upload' AND target = ${`${sha}.webp`}`;
    expect(audit).toEqual([
      { actor: content, actor_role: 'CONTENT' },
      { actor: content, actor_role: 'CONTENT' },
    ]);
  });

  it('refuses anything but a still WebP within the limits', async () => {
    for (const name of ['animated.webp', 'not-webp.png']) {
      const r = await upload(content, b64(fx(name)));
      expect(r.status, name).toBe(400);
      expect(r.body.error?.code).toBe('VALIDATION_FAILED');
    }
    const big = Buffer.alloc(MEDIA_MAX_BYTES + 1);
    expect((await upload(content, b64(big))).body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await upload(content, 'not base64!')).body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('only accepts active content, ops or owner staff, over the CMS signature', async () => {
    const file = b64(fx('thumb-lossless.webp'));
    expect((await upload(support, file)).body.error?.code).toBe('FORBIDDEN');
    expect((await upload(retired, file)).body.error?.code).toBe('FORBIDDEN');
    expect((await upload(uid(), file)).body.error?.code).toBe('FORBIDDEN');
    // the realtime/service secret cannot write media
    expect((await upload(content, file, SECRETS.serviceSigning)).body.error?.code).toBe('SIGNATURE_INVALID');
    expect(objects.size).toBe(1);
  });

  it('reports MEDIA_UNAVAILABLE when no bucket is bound', async () => {
    const bare = await setup('media-off');
    try {
      await bare.admin`INSERT INTO ops.staff (user_id, role) VALUES (${content}, 'CONTENT')`;
      const r = await signedCall(
        bare,
        'POST',
        '/internal/media',
        { editedBy: content, dataBase64: b64(fx('thumb-lossless.webp')) },
        SECRETS.publishSigning,
      );
      expect(r.body.error?.code).toBe('MEDIA_UNAVAILABLE');
    } finally {
      await bare.close();
    }
  });
});

describe('GET /v1/media/:key', () => {
  it('bounds private cache freshness by the signature and verifies it before reading storage', async () => {
    const key = 'restricted.webp';
    objects.set(key, { bytes: new Uint8Array([42]), contentType: 'image/webp' });
    try {
      const url = await signedMediaUrl(signer, key, h.clock.now());
      const initialReads = reads;
      const valid = await h.app.request(url);
      expect(valid.status).toBe(200);
      expect(valid.headers.get('Cache-Control')).toBe('private, max-age=10, must-revalidate');
      expect(new Uint8Array(await valid.arrayBuffer())).toEqual(new Uint8Array([42]));
      expect((await h.app.request(url + '&sig=invalid')).status).toBe(403);
      expect((await h.app.request(url + '&exp=0')).status).toBe(403);
      const expired = await signedMediaUrl(signer, key, h.clock.now() - signer.ttlMs);
      expect((await h.app.request(expired)).status).toBe(403);
      expect(reads - initialReads).toBe(1);
    } finally {
      objects.delete(key);
    }
  });
});
