/**
 * Candidate loading honours each release's validity window (KI-REV-07, handoff B05).
 * A question whose validTo has passed, or whose validFrom is still ahead, is neither served nor counted as pool.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticPublishBody } from '../src/dev/synthetic';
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
