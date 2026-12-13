/**
 * Question version identity (KI-REV-01, T02A-04, handoff B01).
 *
 * An edited question must become a new immutable version; the old version stays readable for releases and runs that
 * pinned it. A known version id with different content, or a new version that reuses a published child id, is
 * refused and leaves the active release unchanged. Published content rows cannot be updated or deleted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalJson, sha256 } from '@ka/shared';
import { syntheticPublishBody, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { clearConfigCache } from '../src/services/config-provider';
import { SECRETS, setup, signedCall, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('publish_identity');
});
afterAll(async () => h?.close());

type Body = Awaited<ReturnType<typeof syntheticPublishBody>>;
const SEED = 'identity-seed';

async function rehash(b: Body) {
  b.manifestHash = await sha256(canonicalJson(b.manifest));
  return b;
}
const publish = (b: unknown) => signedCall(h, 'POST', '/internal/releases/publish', b, SECRETS.publishSigning);
const fresh = (releaseId: string, seq: number, expectedActive: string | null) =>
  syntheticPublishBody({ releaseId, seq, seed: SEED }, { expectedActive });
/** Same mapping the CMS uses: any content edit yields new derived ids (here: deterministic per label). */
function newUuid(label: string) {
  const hex = Buffer.from(label).toString('hex').padEnd(32, '0').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
async function active() {
  const r = await signedCall(h, 'GET', '/internal/releases', undefined, SECRETS.publishSigning);
  return r.body.data.active as string;
}

describe('question version identity', () => {
  let oldVariant: string;
  let oldQv: string;

  it('publishes release 1 and stores a content hash for each version', async () => {
    const b1 = await fresh('r-id-1', 1, null);
    oldVariant = b1.manifest.questions[0]!.variants[0]!.variantId;
    oldQv = b1.manifest.questions[0]!.questionVersionId;
    expect((await publish(b1)).status).toBe(201);
    const [row] = await h.admin<{ content_hash: string | null }[]>`
      SELECT content_hash FROM content.question_versions WHERE question_version_id = ${oldQv}`;
    expect(row!.content_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses an edited answer that kept its version id; nothing changes', async () => {
    const b = await fresh('r-id-2', 2, 'r-id-1');
    (b.manifest.questions[0]!.variants[0] as { options: { text: string }[] }).options[1]!.text = '改過的選項';
    const r = await publish(await rehash(b));
    expect(r.body.error?.code).toBe('CONFLICT');
    expect(r.body.error?.message).toMatch(/different content/);
    expect(await active()).toBe('r-id-1');
    const [n] = await h.admin<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM content.releases WHERE release_id = 'r-id-2'`;
    expect(n!.n).toBe(0);
  });

  it('refuses an edited alias or prompt that kept its version id', async () => {
    const alias = await fresh('r-id-2', 2, 'r-id-1');
    (alias.manifest.questions[0]!.variants[1] as { text: { aliases: string[] } }).text.aliases.push('新別名');
    expect((await publish(await rehash(alias))).body.error?.code).toBe('CONFLICT');
    const prompt = await fresh('r-id-2', 2, 'r-id-1');
    prompt.manifest.questions[0]!.prompts[0]!.text = '改過的題目';
    expect((await publish(await rehash(prompt))).body.error?.code).toBe('CONFLICT');
  });

  it('refuses a new version that reuses a published child id', async () => {
    const b = await fresh('r-id-2', 2, 'r-id-1');
    const q = b.manifest.questions[0]!;
    q.questionVersionId = newUuid('qv-reuse');
    q.version = 2;
    (q.variants[0] as { options: { text: string }[] }).options[1]!.text = '改過的選項';
    const r = await publish(await rehash(b));
    expect(r.body.error?.code).toBe('CONFLICT');
    expect(r.body.error?.message).toMatch(/reuses published child id/);
  });

  it('publishes the edit as a new version; the old version stays readable and unchanged', async () => {
    const b = await fresh('r-id-2', 2, 'r-id-1');
    const q = b.manifest.questions[0]!;
    const newQv = newUuid('qv-edit');
    const newVar = newUuid('var-edit');
    const newPrompt = newUuid('pv-edit');
    q.questionVersionId = newQv;
    q.version = 2;
    q.prompts[0]!.promptVersionId = newPrompt;
    q.prompts[0]!.text = '改過的題目';
    q.variants[0]!.promptVersionId = newPrompt;
    q.variants[0]!.variantId = newVar;
    (q.variants[0] as { options: { text: string }[] }).options[1]!.text = '改過的選項';
    // the TEXT variant pointed at the second prompt, whose id is new too because it belongs to a new version
    const newPrompt2 = newUuid('pv-edit-2');
    const newVar2 = newUuid('var-edit-2');
    q.prompts[1]!.promptVersionId = newPrompt2;
    q.variants[1]!.promptVersionId = newPrompt2;
    const oldVar2 = q.variants[1]!.variantId;
    q.variants[1]!.variantId = newVar2;
    for (const t of b.manifest.topics)
      t.variantIds = t.variantIds.map((v) => (v === oldVariant ? newVar : v === oldVar2 ? newVar2 : v));
    const r = await publish(await rehash(b));
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    expect(await active()).toBe('r-id-2');

    const opts = await h.admin<{ variant_id: string; text: string }[]>`
      SELECT variant_id::text, text FROM content.variant_options WHERE variant_id IN (${oldVariant}, ${newVar}) AND option_id = 'b'`;
    const byId = new Map(opts.map((o) => [o.variant_id, o.text]));
    expect(byId.get(newVar)).toBe('改過的選項');
    expect(byId.get(oldVariant)).not.toBe('改過的選項'); // a run pinned to release 1 still reads its own version

    const inRelease = async (rel: string, v: string) =>
      (
        await h.admin<{ n: number }[]>`
          SELECT count(*)::int AS n FROM content.release_variants WHERE release_id = ${rel} AND variant_id = ${v}`
      )[0]!.n;
    expect(await inRelease('r-id-1', oldVariant)).toBe(1);
    expect(await inRelease('r-id-2', oldVariant)).toBe(0);
    expect(await inRelease('r-id-2', newVar)).toBe(1);
    const versions = await h.admin<{ version: number }[]>`
      SELECT version FROM content.question_versions WHERE question_id = ${q.questionId} ORDER BY version`;
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
  });

  it('a re-review (new verifiedAt) keeps the version and is recorded per release', async () => {
    const b = await fresh('r-id-3', 3, 'r-id-2');
    // release 3 is built from release 1's content (old version of question 0) with a newer review date
    b.manifest.questions[1]!.verifiedAt = '2026-12-01T00:00:00.000Z';
    const r = await publish(await rehash(b));
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    const v = b.manifest.questions[1]!.variants[0]!.variantId;
    const rows = await h.admin<{ release_id: string; verified_at: Date }[]>`
      SELECT release_id, verified_at FROM content.release_variants WHERE variant_id = ${v} ORDER BY release_id`;
    expect(rows.map((x) => [x.release_id, x.verified_at.toISOString()])).toEqual([
      ['r-id-1', '2026-01-01T00:00:00.000Z'],
      ['r-id-2', '2026-01-01T00:00:00.000Z'],
      ['r-id-3', '2026-12-01T00:00:00.000Z'],
    ]);
  });

  it('rejects two versions of one question and duplicate child ids inside one manifest', async () => {
    const b = await fresh('r-id-4', 4, 'r-id-3');
    const copy = structuredClone(b.manifest.questions[0]!);
    copy.questionVersionId = newUuid('qv-dup');
    b.manifest.questions.push(copy);
    const r = await publish(await rehash(b));
    expect(r.body.error?.code).toBe('VALIDATION_FAILED');
    const errors = (r.body.error?.details as { errors: string[] }).errors.join('\n');
    expect(errors).toMatch(/more than one version in this release/);
    expect(errors).toMatch(/used twice in this release/);
  });

  it('rolls back earlier batches when a later batch reuses a published child', async () => {
    const b = await syntheticPublishBody(
      { releaseId: 'r-id-bulk-conflict', seq: 4, seed: 'bulk-identity-other', perTier: 50 },
      { expectedActive: 'r-id-3' },
    );
    const last = b.manifest.questions.at(-1)!.variants[0]!;
    for (const topic of b.manifest.topics)
      topic.variantIds = topic.variantIds.map((id) => (id === last.variantId ? oldVariant : id));
    last.variantId = oldVariant;
    expect(b.manifest.questions.length).toBeGreaterThan(250);
    const r = await publish(await rehash(b));
    expect(r.body.error?.message).toMatch(/reuses published child id/);
    expect(await active()).toBe('r-id-3');
    expect(
      await h.admin`
      SELECT question_version_id FROM content.question_versions
      WHERE question_version_id = ${b.manifest.questions[0]!.questionVersionId}`,
    ).toEqual([]);
  });

  it('rejects a wrong manifest hash and a concurrent publish of the same sequence', async () => {
    const b = await fresh('r-id-5', 5, 'r-id-3');
    b.manifestHash = 'f'.repeat(64);
    expect((await publish(b)).body.error?.code).toBe('VALIDATION_FAILED');
    const x = await fresh('r-id-5a', 5, 'r-id-3');
    const y = await syntheticPublishBody({ releaseId: 'r-id-5b', seq: 5, seed: 'other-seed' }, undefined);
    const results = await Promise.all([publish(x), publish(y)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    clearConfigCache();
  });

  it('backfills the hash of a version published before migration 0009 when it is republished unchanged', async () => {
    await h.admin.unsafe(`ALTER TABLE content.question_versions DISABLE TRIGGER question_versions_immutable`);
    await h.admin`UPDATE content.question_versions SET content_hash = NULL`;
    await h.admin.unsafe(`ALTER TABLE content.question_versions ENABLE TRIGGER question_versions_immutable`);
    const b = await fresh('r-id-6', 6, await active());
    expect((await publish(b)).status).toBe(201);
    const [row] = await h.admin<{ content_hash: string | null }[]>`
      SELECT content_hash FROM content.question_versions WHERE question_version_id = ${oldQv}`;
    expect(row!.content_hash).toMatch(/^[0-9a-f]{64}$/);
    // a direct backfill that changes anything else is still refused
    await expect(
      h.admin`UPDATE content.question_versions SET content_hash = NULL, explanation = 'x' WHERE question_version_id = ${oldQv}`,
    ).rejects.toThrow(/immutable/);
  });

  it('published content rows are immutable even for the API role', async () => {
    await expect(
      h.api`UPDATE content.variant_options SET text = 'tampered' WHERE variant_id = ${oldVariant}`,
    ).rejects.toThrow(/immutable/);
    await expect(h.api`DELETE FROM content.answer_aliases WHERE true`).rejects.toThrow(/immutable|permission/);
    await expect(
      h.api`UPDATE content.question_versions SET explanation = 'x' WHERE question_version_id = ${oldQv}`,
    ).rejects.toThrow(/immutable/);
  });
});

describe('text.defaultProfile (KI-CFG-09)', () => {
  const PSEED = 'profile-seed';
  const withProfile = async (releaseId: string, seq: number, expectedActive: string, profile: string | undefined) => {
    const b = await syntheticPublishBody(
      { releaseId, seq, seed: PSEED, config: { ...TEST_CONFIG_LAYER, text: { defaultProfile: 'strict-v1' } } },
      { expectedActive },
    );
    for (const q of b.manifest.questions)
      for (const v of q.variants) {
        const t = (v as { text?: { profile?: string } }).text;
        if (!t) continue;
        if (profile === undefined) delete t.profile;
        else t.profile = profile;
      }
    return rehash(b);
  };
  let txVariant: string;

  it('a text variant without a profile is stored with the ruleset default', async () => {
    const b = await withProfile('r-prof-1', 20, await active(), undefined);
    txVariant = b.manifest.questions[0]!.variants.find((v) => v.answerMode === 'TEXT_ENTRY')!.variantId;
    const r = await publish(b);
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    const [row] = await h.admin<{ normalization_profile: string }[]>`
      SELECT normalization_profile FROM content.answer_variants WHERE variant_id = ${txVariant}`;
    expect(row!.normalization_profile).toBe('strict-v1');
  });

  it('the same content with the default written out is the same version', async () => {
    const r = await publish(await withProfile('r-prof-2', 21, 'r-prof-1', 'strict-v1'));
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  });

  it('the same ids judged with another profile are refused as different content', async () => {
    const r = await publish(await withProfile('r-prof-3', 22, 'r-prof-2', 'default-v1'));
    expect(r.body.error?.code).toBe('CONFLICT');
    expect(await active()).toBe('r-prof-2');
  });

  it('a ruleset whose default profile is not allowed is rejected', async () => {
    const b = await syntheticPublishBody(
      {
        releaseId: 'r-prof-4',
        seq: 23,
        seed: PSEED,
        config: { ...TEST_CONFIG_LAYER, text: { defaultProfile: 'strict-v1', allowedProfiles: ['default-v1'] } },
      },
      { expectedActive: 'r-prof-2' },
    );
    const r = await publish(b);
    expect(r.body.error?.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(r.body.error?.details)).toMatch(/defaultProfile must be one of allowedProfiles/);
    clearConfigCache();
  });
});

describe('topic.enabledAnswerModesDefault (KI-CFG-01)', () => {
  const MSEED = 'modes-seed';
  const build = async (releaseId: string, seq: number, expectedActive: string, text: boolean | undefined) => {
    const b = await syntheticPublishBody(
      {
        releaseId,
        seq,
        seed: MSEED,
        config:
          text === undefined
            ? TEST_CONFIG_LAYER
            : {
                ...TEST_CONFIG_LAYER,
                topic: { enabledAnswerModesDefault: { MULTIPLE_CHOICE: !text, TEXT_ENTRY: text } },
              },
      },
      { expectedActive },
    );
    for (const t of b.manifest.topics) delete (t as { answerModes?: string[] }).answerModes;
    return rehash(b);
  };
  const modesOf = async (releaseId: string) =>
    (
      await h.admin<{ answer_modes: string[] }[]>`
        SELECT answer_modes FROM content.release_topics WHERE release_id = ${releaseId} ORDER BY sort, topic_id LIMIT 1`
    )[0]!.answer_modes;

  it('a topic without answer modes opens the ruleset defaults (multiple choice only out of the box)', async () => {
    const r = await publish(await build('r-modes-1', 30, await active(), undefined));
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    expect(await modesOf('r-modes-1')).toEqual(['MULTIPLE_CHOICE']);
  });

  it('a ruleset that enables text entry by default opens it for such topics', async () => {
    const r = await publish(await build('r-modes-2', 31, 'r-modes-1', true));
    expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    expect(await modesOf('r-modes-2')).toEqual(['TEXT_ENTRY']);
    clearConfigCache();
  });
});

it('rolls back earlier membership batches when a later question conflicts', async () => {
  const seed = 'membership-batch-boundary';
  const good = await syntheticPublishBody(
    { releaseId: 'r-batch-good', seq: 1, seed, perTier: 85 },
    {
      expectedActive: null,
    },
  );
  const bad = await syntheticPublishBody(
    { releaseId: 'r-batch-bad', seq: 2, seed, perTier: 85 },
    {
      expectedActive: 'r-batch-good',
    },
  );
  const isolated = await setup('publish_batch_boundary');
  try {
    const submit = (body: Body) =>
      signedCall(isolated, 'POST', '/internal/releases/publish', body, SECRETS.publishSigning);
    expect((await submit(good)).status).toBe(201);
    bad.manifest.questions.at(-1)!.explanation = '違反不可變版本的測試內容';
    expect((await submit(await rehash(bad))).body.error?.code).toBe('CONFLICT');
    const [row] = await isolated.admin`
      SELECT (SELECT release_id FROM content.active_release) AS active,
        (SELECT count(*)::int FROM content.release_variants WHERE release_id = 'r-batch-bad') AS partial_rows`;
    expect(row).toMatchObject({ active: 'r-batch-good', partial_rows: 0 });
  } finally {
    await isolated.close();
  }
});
