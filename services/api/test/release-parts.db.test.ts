/**
 * A large release sent in parts (ADR 0046): the CMS stores the questions first, then validates and publishes a
 * manifest that only names the parts. The result in the database must be the one a single request gives.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, canonicalJson, sha256 } from '@ka/shared';
import type { MediaStore } from '../src/deps';
import { syntheticPublishBody } from '../src/dev/synthetic';
import { signedMediaUrl } from '../src/services/content';
import { PARTS_PREFIX } from '../src/services/release-parts';
import { SECRETS, setup, signedCall, type Harness } from './helpers';

let h: Harness;
const objects = new Map<string, Uint8Array>();
const signer = { baseUrl: 'http://localhost', secret: SECRETS.publishSigning, ttlMs: 10_000 };
const store: MediaStore = {
  async get(key) {
    const o = objects.get(key);
    return o ? { body: o, contentType: 'application/json' } : null;
  },
  async putIfAbsent(key, bytes) {
    if (objects.has(key)) return false;
    objects.set(key, bytes);
    return true;
  },
  async delete(key) {
    objects.delete(key);
  },
};
beforeAll(async () => {
  h = await setup('release_parts', { overrides: { mediaStore: store, media: signer, reuseContentBanks: true } });
});
afterAll(async () => h?.close());

type Body = Awaited<ReturnType<typeof syntheticPublishBody>>;
const cms = (path: string, body: unknown, secret = SECRETS.publishSigning) =>
  signedCall(h, 'POST', `/internal/releases/${path}`, body, secret);

/** Sends a body the way the CMS does: parts first, then the manifest without its questions. */
async function inParts(b: Body, size = 70) {
  const parts: string[] = [];
  for (let i = 0; i < b.manifest.questions.length; i += size) {
    const r = await cms('parts', { questions: b.manifest.questions.slice(i, i + size) });
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    parts.push(r.body.data.part);
  }
  return { ...b, manifest: { ...b.manifest, questions: [] }, parts };
}

describe('a release in parts', () => {
  it('is validated and published like the same release in one request, and shares its bank', async () => {
    const whole = await syntheticPublishBody({ releaseId: 'whole-1', seq: 1, seed: 'parts' }, { expectedActive: null });
    const plain = await cms('validate', { manifest: whole.manifest });
    expect((await cms('publish', whole)).status).toBe(201);

    const next = await syntheticPublishBody(
      { releaseId: 'parts-2', seq: 2, seed: 'parts' },
      { expectedActive: 'whole-1' },
    );
    const sent = await inParts(next);
    expect(sent.parts.length).toBeGreaterThan(2);
    const review = await cms('validate', { manifest: sent.manifest, parts: sent.parts });
    expect(review.body.data.ok).toBe(plain.body.data.ok);
    expect(review.body.data.pool).toEqual(plain.body.data.pool);
    expect(review.body.data.manifestHash).toBe(next.manifestHash);

    const r = await cms('publish', sent);
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    // the same questions: membership is shared with the first release instead of written again
    expect(await h.admin`SELECT bank_owner_release_id FROM content.releases WHERE release_id = 'parts-2'`).toEqual([
      { bank_owner_release_id: 'whole-1' },
    ]);
    // nothing is left in the bucket, and a retry of the finished release is still answered from its record
    expect([...objects.keys()].filter((k) => k.startsWith(PARTS_PREFIX))).toEqual([]);
    expect((await cms('publish', await inParts(next))).body.data.replayed).toBe(true);
  });

  it('writes new questions from the parts', async () => {
    const b = await syntheticPublishBody(
      { releaseId: 'parts-3', seq: 3, seed: 'other' },
      { expectedActive: 'parts-2' },
    );
    const r = await cms('publish', await inParts(b));
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    const [n] = await h.admin<{ n: number }[]>`
      SELECT count(DISTINCT question_id)::int AS n FROM content.release_variants WHERE release_id = 'parts-3'`;
    expect(n!.n).toBe(b.manifest.questions.length);
  });

  it('refuses a missing, changed, reordered or doubled part and leaves the active release', async () => {
    const b = await syntheticPublishBody(
      { releaseId: 'parts-4', seq: 4, seed: 'third' },
      { expectedActive: 'parts-3' },
    );
    const sent = await inParts(b);
    const status = async (body: unknown) => (await cms('publish', body)).status;
    expect(await status({ ...sent, parts: sent.parts.slice(1) })).toBe(400);
    expect(await status({ ...sent, parts: [...sent.parts].reverse() })).toBe(400);
    expect(await status({ ...sent, parts: [...sent.parts, 'a'.repeat(64)] })).toBe(404);
    expect(await status({ ...sent, manifest: b.manifest })).toBe(400);
    const key = `${PARTS_PREFIX}${sent.parts[0]}.json`;
    const original = objects.get(key)!;
    objects.set(key, new TextEncoder().encode('[]'));
    expect(await status(sent)).toBe(400);
    objects.set(key, original);
    const [a] = await h.admin`SELECT release_id FROM content.active_release`;
    expect(a!.release_id).toBe('parts-3');
    expect(await status(sent)).toBe(201);
  });

  it('checks a part when it arrives, takes it only from the CMS, and never serves it', async () => {
    const b = await syntheticPublishBody({ releaseId: 'parts-5', seq: 5, seed: 'fourth' }, { expectedActive: null });
    const q = b.manifest.questions[0]!;
    expect((await cms('parts', { questions: [{ ...q, extra: 1 }] })).status).toBe(400);
    expect((await cms('parts', { questions: [q] }, SECRETS.serviceSigning)).status).toBe(401);
    const { part } = (await cms('parts', { questions: [q] })).body.data;
    expect(part).toBe(await sha256(new TextDecoder().decode(objects.get(`${PARTS_PREFIX}${part}.json`)!)));
    const url = new URL(await signedMediaUrl(signer, `${PARTS_PREFIX}${part}.json`, h.clock.now()));
    const res = await h.app.request(url.pathname + url.search);
    expect(res.status).toBe(404);
    expect(await sha256(canonicalJson(b.manifest))).toBe(b.manifestHash);
  });

  it('names at review an achievement edited without a new version', async () => {
    const award = ACHIEVEMENTS[0]!;
    const [active] = await h.admin<{ id: string }[]>`SELECT release_id AS id FROM content.active_release`;
    await h.admin`INSERT INTO content.release_catalogs (release_id, kind, payload)
      VALUES (${active!.id}, 'ACHIEVEMENTS', ${h.admin.json([award] as never)})`;
    const b = await syntheticPublishBody({ releaseId: 'parts-6', seq: 6, seed: 'parts' }, { expectedActive: null });
    const about = async (row: object) => {
      const r = await cms('validate', { manifest: { ...b.manifest, achievements: [row] } });
      return r.body.data.errors.filter((e: string) => e.includes('requires a new version'));
    };
    expect(await about(award)).toEqual([]);
    expect(await about({ ...award, reward: { coins: 777 } })).toHaveLength(1);
    expect(await about({ ...award, version: 4, reward: { coins: 777 } })).toEqual([]);
    expect(
      await about({ ...award, version: 4, condition: { ...award.condition, target: award.condition.target + 1 } }),
    ).toHaveLength(1);
  });
});
