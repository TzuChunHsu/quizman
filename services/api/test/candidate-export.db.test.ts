import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import type { CategoryBank } from '@ka/game-engine';
import { mergeApprovedCandidates } from '@ka/question-bank';
import { createCategoryBankSource, pinCategoryBank, type CategoryBankSource } from '../src/services/category-banks';
import { exportSummary } from '../../../infra/directus/extensions/ka-candidate-review/src/review-client.js';
import { DEFAULT_CONFIG } from '@ka/shared';
import { SECRETS, setup, signedCall, uid, type Harness } from './helpers';

const bank: CategoryBank = {
  schemaVersion: 1,
  id: 'fruits',
  nameZhTW: '水果',
  nameEn: 'Fruits',
  boundaryZhTW: '常見水果',
  categoryType: 'OPEN',
  difficulty: 'EASY',
  ageRating: 'ALL',
  coverAssetId: null,
  iconAssetId: null,
  profile: 'default-v1',
  closedSet: null,
  volatile: false,
  sources: [{ text: 'qa' }],
  license: 'CC0',
  origin: 'HUMAN',
  isTestData: false,
  review: { status: 'APPROVED', reviewer: 'qa', reviewedAt: '2026-12-01T00:00:00Z' },
  publishStatus: 'PUBLISHED',
  enabled: true,
  version: 3,
  answers: [
    { id: 'fruits.0001', canonical: '番茄', synonyms: ['西紅柿'], aliases: ['tomato'] },
    { id: 'fruits.0002', canonical: '香蕉' },
  ],
  confusables: [{ value: '小黃瓜', reason: 'vegetable' }],
  banned: [],
};

describe.skipIf(!process.env.TEST_DATABASE_URL)('reviewed candidate export for the next bank version', () => {
  let h: Harness;
  const path = '/internal/admin/survival/candidates/export';
  let source: CategoryBankSource | undefined;

  beforeAll(async () => {
    h = await setup('candidate_export', {
      overrides: {
        categoryBanks: {
          async current(id) {
            if (source) return source.current(id);
            return id === 'fruits' ? [bank] : [];
          },
          async exact(id, version) {
            return source ? source.exact(id, version) : null;
          },
        },
      },
    });
  }, 60_000);
  afterAll(async () => h?.close());

  it('reports each approval against the live bank, owner only, audited, without changing anything', async () => {
    const owner = uid();
    const content = uid();
    await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${owner}, 'OWNER', true), (${content}, 'CONTENT', true)`;
    const ids = Array.from({ length: 7 }, () => uid()) as [string, string, string, string, string, string, string];
    await h.admin`INSERT INTO game.cs_candidate_answers
      (candidate_id, category_id, normalized_answer, display_answer, status, canonical_answer_id, reviewed_by, reviewed_at)
      VALUES
      (${ids[0]}, 'fruits', '芭樂', '芭樂', 'APPROVED', NULL, ${owner}, now()),
      (${ids[1]}, 'fruits', '香蕉', '香蕉', 'APPROVED', NULL, ${owner}, now()),
      (${ids[2]}, 'fruits', '蕃茄', '蕃茄', 'MERGED', 'fruits.0001', ${owner}, now()),
      (${ids[3]}, 'fruits', '小黃瓜', '小黃瓜', 'APPROVED', NULL, ${owner}, now()),
      (${ids[4]}, 'fruits', 'banana', '西紅柿', 'MERGED', 'fruits.0002', ${owner}, now()),
      (${ids[5]}, 'veggies', '茄子', '茄子', 'APPROVED', NULL, ${owner}, now()),
      (${ids[6]}, 'fruits', '蘋果', '蘋果', 'REJECTED', NULL, ${owner}, now())`;
    const before = await h.admin`SELECT candidate_id, status, reviewed_at FROM game.cs_candidate_answers ORDER BY 1`;

    expect((await signedCall(h, 'POST', path, { staffId: content }, SECRETS.publishSigning)).status).toBe(403);
    expect((await signedCall(h, 'POST', path, { staffId: owner }, SECRETS.serviceSigning)).status).toBe(401);
    expect((await signedCall(h, 'POST', path, { staffId: owner, extra: 1 }, SECRETS.publishSigning)).status).toBe(400);

    const res = await signedCall(h, 'POST', path, { staffId: owner }, SECRETS.publishSigning);
    expect(res.status).toBe(200);
    const { candidates, currentVersions } = res.body.data;
    expect(currentVersions).toEqual({ fruits: 3, veggies: null });
    const state = Object.fromEntries(
      candidates.map((x: { candidateId: string; state: string }) => [x.candidateId, x.state]),
    );
    expect(state).toEqual({
      [ids[0]]: 'PENDING_NEXT_VERSION',
      [ids[1]]: 'IN_CURRENT_BANK',
      [ids[2]]: 'PENDING_NEXT_VERSION',
      [ids[3]]: 'CONFLICT',
      [ids[4]]: 'CONFLICT',
      [ids[5]]: 'NO_CURRENT_BANK',
    });
    expect(candidates.find((x: { candidateId: string }) => x.candidateId === ids[4]).detail).toBe(
      'accepted as fruits.0001',
    );

    const one = await signedCall(h, 'POST', path, { staffId: owner, categoryId: 'veggies' }, SECRETS.publishSigning);
    expect(one.body.data.candidates).toHaveLength(1);

    expect(await h.admin`SELECT candidate_id, status, reviewed_at FROM game.cs_candidate_answers ORDER BY 1`).toEqual(
      before,
    );
    const audit = await h.admin`SELECT actor, action, target, detail FROM ops.audit_log
      WHERE action = 'survival.candidate_export' ORDER BY created_at`;
    expect(audit).toEqual([
      {
        actor: owner,
        action: 'survival.candidate_export',
        target: 'all',
        detail: { categoryId: null, count: 6, pending: 2 },
      },
      {
        actor: owner,
        action: 'survival.candidate_export',
        target: 'veggies',
        detail: { categoryId: 'veggies', count: 1, pending: 0 },
      },
    ]);
  });

  it('closes the loop: approvals become the next private version, new rooms get it, pinned rooms keep theirs', async () => {
    const owner = uid();
    await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${owner}, 'OWNER', true)`;
    await h.admin`DELETE FROM game.cs_candidate_answers`;
    const added = uid();
    const merged = uid();
    await h.admin`INSERT INTO game.cs_candidate_answers
      (candidate_id, category_id, normalized_answer, display_answer, status, canonical_answer_id, reviewed_by, reviewed_at)
      VALUES (${added}, 'fruits', '芭樂', '芭樂', 'APPROVED', NULL, ${owner}, now()),
             (${merged}, 'fruits', 'banana', 'banana', 'MERGED', 'fruits.0002', ${owner}, now())`;

    const before = await signedCall(h, 'POST', path, { staffId: owner }, SECRETS.publishSigning);
    const { file } = exportSummary(before.body.data, '2026-12-17T00:00:00.000Z');
    const next = mergeApprovedCandidates(bank, JSON.parse(file), {
      reviewer: 'zj',
      reviewedAt: '2026-12-17T01:00:00.000Z',
      policy: { schemaVersion: 1, openSetMinimumByDifficulty: { EASY: 2, NORMAL: 2, HARD: 2 } },
    });
    expect(next.outcomes.map((o) => o.result)).toEqual(['ADDED', 'MERGED']);
    const v4 = next.bank as unknown as CategoryBank;
    expect(v4.version).toBe(4);

    const sha = (t: string) => createHash('sha256').update(t).digest('hex');
    const v3Bytes = JSON.stringify(bank);
    const v4Bytes = JSON.stringify(v4);
    const manifest = JSON.stringify([
      { id: 'fruits', version: 3, sha256: sha(v3Bytes), current: false },
      { id: 'fruits', version: 4, sha256: sha(v4Bytes), current: true },
    ]);
    const objects = new Map([
      ['category-banks/v3/fruits.json', v3Bytes],
      ['category-banks/v4/fruits.json', v4Bytes],
      [`category-banks/manifests/${sha(manifest)}.json`, manifest],
    ]);
    source = createCategoryBankSource(
      undefined,
      {
        async get(key) {
          const text = objects.get(key);
          return text === undefined ? null : { size: Buffer.byteLength(text), text: async () => text };
        },
      },
      sha(manifest),
    );

    const after = await signedCall(h, 'POST', path, { staffId: owner }, SECRETS.publishSigning);
    expect(after.body.data.currentVersions).toEqual({ fruits: 4 });
    expect(after.body.data.candidates.map((x: { state: string }) => x.state)).toEqual([
      'IN_CURRENT_BANK',
      'IN_CURRENT_BANK',
    ]);
    const current = await source!.current('fruits');
    expect(
      pinCategoryBank(
        { ...DEFAULT_CONFIG, flags: { ...DEFAULT_CONFIG.flags, categorySurvival: true } },
        { categoryId: 'fruits', playerCount: 3 },
        { nextUint32: () => 0 },
        current,
      ).version,
    ).toBe(4);
    expect((await source!.exact('fruits', 3))?.answers).toHaveLength(2);
    // The candidates themselves were never touched by publishing.
    const rows = await h.admin`SELECT status FROM game.cs_candidate_answers ORDER BY status`;
    expect(rows.map((r) => r.status)).toEqual(['APPROVED', 'MERGED']);
    source = undefined;
  });
});
