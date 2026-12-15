import type { Sql } from '@ka/db';
import { DEFAULT_CONFIG } from '@ka/shared';
import { describe, expect, it, vi } from 'vitest';
import { rankedState } from '../src/services/matches';

describe('live ranked readiness', () => {
  it('does not trust publication readiness after the live pool loses eligible families', async () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.flags.ranked = true;
    config.ranked.schedule.MULTIPLE_CHOICE = { alwaysOpen: true, windows: [] };
    const run = vi.fn((query: unknown) => {
      if (!Array.isArray(query)) return query;
      const statement = query.join(' ');
      if (statement.includes('content.release_variants'))
        return [{ category: null, difficulty: null, families: 0, questions: 0 }];
      if (statement.includes('content.releases'))
        return [{ summary: { rankedReady: { MULTIPLE_CHOICE: { ok: true } } } }];
      return [{ season_id: 'season-1', ends_at: new Date('2027-01-01') }];
    });
    await expect(
      rankedState(
        run as unknown as Sql,
        {
          releaseId: 'r-live',
          configHash: 'hash',
          config,
          overrides: {},
        },
        'MULTIPLE_CHOICE',
        Date.parse('2026-12-15T12:00:00Z'),
      ),
    ).rejects.toMatchObject({
      code: 'QUEUE_CLOSED',
      message: 'current ranked pool for this answer mode is not ready',
    });
  });
});
