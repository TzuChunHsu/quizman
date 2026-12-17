/**
 * Candidate loading honours each release's validity window (KI-REV-07, handoff B05).
 * A question whose validTo has passed, or whose validFrom is still ahead, is neither served nor counted as pool.
 * A question whose review is older than pool.verificationDays (volatile or stable) is not served either (KI-CFG-06).
 */
import { seededRng } from '@ka/game-engine';
import { sampleBoundedPool } from '../src/services/bounded-pool';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticPublishBody, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { loadCandidates, poolHealth } from '../src/services/plans';
import { publish } from '../src/services/releases';
import { canonicalJson, sha256 } from '@ka/shared';
import { clearConfigCache, loadActiveConfig } from '../src/services/config-provider';
import { setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('pool_validity');
});
afterAll(async () => h?.close());

const T0 = Date.parse('2026-12-11T00:00:00Z');
const DAY = 86_400_000;

describe('pool validity window', () => {
  it('excludes expired and not-yet-valid variants from candidates and pool health', async () => {
    const b = await syntheticPublishBody({ releaseId: 'r-valid', seq: 1, topics: 1 }, { expectedActive: null });
    const qs = b.manifest.questions as Array<
      (typeof b.manifest.questions)[number] & { validFrom?: string; validTo?: string }
    >;
    const expired = qs[0]!;
    const future = qs[1]!;
    const window = qs[2]!;
    expired.validTo = new Date(T0 - DAY).toISOString();
    future.validFrom = new Date(T0 + DAY).toISOString();
    window.validFrom = new Date(T0 - DAY).toISOString();
    window.validTo = new Date(T0 + DAY).toISOString();
    b.manifestHash = await sha256(canonicalJson(b.manifest));
    await publish(h.api, b, { poolGate: 'warn', activate: { expectedActive: null }, actor: 'test' });
    clearConfigCache();

    const ids = async (at: number) =>
      new Set(
        (
          await loadCandidates(h.api, {
            at,
            releaseId: 'r-valid',
            answerMode: 'MULTIPLE_CHOICE',
            locale: 'zh-TW',
            region: 'TW',
          })
        ).map((c) => c.questionId),
      );
    const now = await ids(T0);
    expect(now.has(expired.questionId)).toBe(false);
    expect(now.has(future.questionId)).toBe(false);
    expect(now.has(window.questionId)).toBe(true);
    expect(now.size).toBe(qs.length - 2);

    const later = await ids(T0 + 2 * DAY);
    expect(later.has(future.questionId)).toBe(true);
    expect(later.has(window.questionId)).toBe(false); // validTo is exclusive

    const topicId = b.manifest.topics[0]!.topicId;
    const { config } = await loadActiveConfig(h.api, T0, { fresh: true });
    const families = async (at: number) => {
      const health = await poolHealth(h.api, config, 'r-valid', topicId, at);
      return health.rows.filter((r) => r.answer_mode === 'MULTIPLE_CHOICE').reduce((n, r) => n + r.families, 0);
    };
    expect(await families(T0)).toBe(qs.length - 2);
    expect(await families(T0 - 2 * DAY)).toBe(qs.length - 2); // expired one valid again, window and future not yet
  });
});

describe('verification age (pool.verificationDays, KI-CFG-06)', () => {
  // the shipped defaults; the test layer itself allows 1095 stable days so fixtures stay served
  const config = {
    ...TEST_CONFIG_LAYER,
    pool: { ...TEST_CONFIG_LAYER.pool, verificationDays: { volatile: 90, stable: 365 } },
  };
  it('skips variants whose review is older than the volatile or stable limit', async () => {
    const b = await syntheticPublishBody(
      { releaseId: 'r-verify', seq: 2, topics: 1, seed: 'verify-seed', config },
      { expectedActive: 'r-valid' },
    );
    const qs = b.manifest.questions as Array<
      (typeof b.manifest.questions)[number] & { volatile?: boolean; verifiedAt: string }
    >;
    // defaults: volatile 90 days, stable 365 days
    const freshVolatile = qs[0]!;
    const staleVolatile = qs[1]!;
    const staleStable = qs[2]!;
    const oldStable = qs[3]!;
    freshVolatile.volatile = true;
    freshVolatile.verifiedAt = new Date(T0 - 30 * DAY).toISOString();
    staleVolatile.volatile = true;
    staleVolatile.verifiedAt = new Date(T0 - 120 * DAY).toISOString();
    staleStable.verifiedAt = new Date(T0 - 400 * DAY).toISOString();
    oldStable.verifiedAt = new Date(T0 - 120 * DAY).toISOString(); // older than 90 but stable → still served
    b.manifestHash = await sha256(canonicalJson(b.manifest));
    const r = await publish(h.api, b, { poolGate: 'warn', activate: { expectedActive: 'r-valid' }, actor: 'test' });
    expect(r.status).toBe('VERIFIED');
    clearConfigCache();
    const active = (await loadActiveConfig(h.api, T0, { fresh: true })).config;
    expect(active.pool.verificationDays).toEqual({ volatile: 90, stable: 365 });

    const served = new Set(
      (
        await loadCandidates(h.api, {
          at: T0,
          releaseId: 'r-verify',
          answerMode: 'MULTIPLE_CHOICE',
          locale: 'zh-TW',
          region: 'TW',
          verificationDays: active.pool.verificationDays,
        })
      ).map((c) => c.questionId),
    );
    expect(served.has(freshVolatile.questionId)).toBe(true);
    expect(served.has(oldStable.questionId)).toBe(true);
    expect(served.has(staleVolatile.questionId)).toBe(false);
    expect(served.has(staleStable.questionId)).toBe(false);
    expect(served.size).toBe(qs.length - 2);
    const sample = () =>
      sampleBoundedPool(
        h.api,
        {
          at: T0,
          releaseId: 'r-verify',
          answerMode: 'MULTIPLE_CHOICE',
          locale: 'zh-TW',
          region: 'TW',
          topicIds: [b.manifest.topics[0]!.topicId],
          verificationDays: active.pool.verificationDays,
        },
        {
          count: 20,
          difficultyQuota: { EASY: 20 },
          rng: seededRng('bounded-validity'),
          recentExposure: new Map([[freshVolatile.questionId, T0]]),
        },
      );
    const assertEligibility = (samples: Awaited<ReturnType<typeof sample>>) => {
      expect(samples).not.toBeNull();
      const sampled = new Set(samples!.map((p) => p.questionId));
      expect(sampled.has(freshVolatile.questionId)).toBe(false);
      expect(sampled.has(staleVolatile.questionId)).toBe(false);
      expect(sampled.has(staleStable.questionId)).toBe(false);
      expect(sampled.has(oldStable.questionId)).toBe(true);
    };
    assertEligibility(await sample());
    const [catalog] = await h.admin<{ owner_id: string }[]>`
      SELECT content.rebuild_selection_ordinals('r-verify') AS owner_id`;
    expect(catalog?.owner_id).toBe('r-verify');
    assertEligibility(await sample());

    const health = await poolHealth(h.api, active, 'r-verify', b.manifest.topics[0]!.topicId, T0);
    const families = health.rows.filter((x) => x.answer_mode === 'MULTIPLE_CHOICE').reduce((n, x) => n + x.families, 0);
    expect(families).toBe(qs.length - 2);
  });

  it('warns at publish about a question already past its verification age', async () => {
    const b = await syntheticPublishBody(
      { releaseId: 'r-verify-2', seq: 3, topics: 1, seed: 'verify-seed-2', config },
      undefined,
    );
    const q = b.manifest.questions[0]! as { verifiedAt: string; questionId: string };
    q.verifiedAt = new Date(Date.parse(b.manifest.createdAt) - 400 * DAY).toISOString();
    b.manifestHash = await sha256(canonicalJson(b.manifest));
    const r = await publish(h.api, b, { poolGate: 'warn', actor: 'test' });
    expect((r as { warnings?: string[] }).warnings?.join('\n')).toMatch(
      new RegExp(`${q.questionId}: verified 400 days ago \\(limit 365\\)`),
    );
  });
});
