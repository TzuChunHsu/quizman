import { describe, expect, it } from 'vitest';
import * as plan from '../src/plan';

// the local runner is plain JavaScript (no build step on the Owner's computer); its rules must equal the Worker's
const local = (await import('../local/local-backup.mjs' as string)) as {
  dayKey: (n: number) => string;
  fileKey: (d: string, t: string) => string;
  manifestKey: (d: string, t: string) => string;
  STATUS_KEY: string;
  retentionPlan: typeof plan.retentionPlan;
  isDue: (s: object, now: number, h?: number) => { due: boolean; reason: string };
  hoursSinceSuccess: (s: object, now: number) => number | null;
  redact: (t: string) => string;
};

const days = (from: string, n: number) =>
  Array.from({ length: n }, (_, i) => plan.dayKey(Date.parse(`${from}T08:00:00Z`) + i * 86_400_000));

describe('local backup runner (Supabase Free, Owner decision 2026-12-12)', () => {
  it('stores files under the same keys as the Worker', () => {
    const t = Date.parse('2026-12-12T07:30:00Z');
    expect(local.dayKey(t)).toBe(plan.dayKey(t));
    expect(local.fileKey('2026-12-12', 'game')).toBe(plan.fileKey('2026-12-12', 'game'));
    expect(local.manifestKey('2026-12-12', 'cms')).toBe(plan.manifestKey('2026-12-12', 'cms'));
    expect(local.STATUS_KEY).toBe(plan.STATUS_KEY);
  });

  it('removes old backups by exactly the Worker rule', () => {
    const all = days('2026-01-01', 400);
    for (const n of [1, 30, 100, 400]) {
      const some = all.slice(0, n).filter((_, i) => i % 3 !== 1); // with gaps, as when the computer was off
      const today = some.at(-1)!;
      for (const ok of [true, false])
        expect(local.retentionPlan(some, today, 14, 6, ok, 8)).toEqual(plan.retentionPlan(some, today, 14, 6, ok, 8));
    }
  });

  it('runs when the last success is 20 hours old, and retries a failure after an hour', () => {
    const now = Date.parse('2026-12-12T12:00:00Z');
    const h = (n: number) => new Date(now - n * 3_600_000).toISOString();
    expect(local.isDue({}, now)).toEqual({ due: true, reason: 'never' });
    expect(local.isDue({ lastSuccessAt: h(5) }, now).due).toBe(false);
    expect(local.isDue({ lastSuccessAt: h(21) }, now)).toEqual({ due: true, reason: 'stale' });
    // the computer was off for three days: the first start after it backs up
    expect(local.isDue({ lastSuccessAt: h(72), lastAttemptAt: h(72) }, now).due).toBe(true);
    expect(local.isDue({ lastSuccessAt: h(30), lastAttemptAt: h(0.5), lastError: 'x' }, now).due).toBe(false);
    expect(local.isDue({ lastSuccessAt: h(30), lastAttemptAt: h(2), lastError: 'x' }, now).due).toBe(true);
    expect(local.hoursSinceSuccess({ lastSuccessAt: h(37) }, now)).toBe(37);
    expect(local.hoursSinceSuccess({}, now)).toBeNull();
  });

  it('never prints a connection string', () => {
    expect(local.redact('failed postgresql://postgres:pw@host:5432/db x')).toBe('failed postgresql://… x');
  });
});

describe('watchdog (BACKUP_MODE=local)', () => {
  it('alerts when the newest status is old or failed, and stays quiet otherwise', () => {
    const now = Date.parse('2026-12-12T12:00:00Z');
    const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const good = (h: number) => ({ day: '2026-12-12', at: at(h), results: [{ target: 'game', ok: true }] });
    expect(plan.watchdogText(good(10), now)).toBeNull();
    expect(plan.watchdogText(good(40), now)).toMatch(/40 小時/);
    expect(plan.watchdogText(null, now)).toMatch(/沒有任何備份紀錄/);
    expect(
      plan.watchdogText({ ...good(2), results: [{ target: 'game', ok: false, stage: 'backup', error: 'x' }] }, now),
    ).toMatch(/失敗/);
  });
});
