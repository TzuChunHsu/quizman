// The CMS job queue for cosmetic renders (ASSET-07) against real PostgreSQL: the SQL in
// infra/directus/extensions/ka-publish/src/cosmetic-assets.js is what the Directus hook runs through knex on the
// CMS database. Here it runs through postgres.js on a scratch table with the same columns.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JOB, sqlJobStore } from '../../../infra/directus/extensions/ka-publish/src/cosmetic-assets.js';
import { setup, type Harness } from './helpers';

describe.skipIf(!process.env.TEST_DATABASE_URL)('cosmetic render job queue (SQL)', () => {
  let h: Harness;
  let store: ReturnType<typeof sqlJobStore>;
  const T0 = Date.parse('2026-12-17T12:00:00Z');

  beforeAll(async () => {
    h = await setup('cosmetic_job_queue');
    await h.admin.unsafe(`CREATE TABLE ka_cosmetic_assets (
      id uuid PRIMARY KEY, type text, source uuid, extra_sources json,
      job_status text, job_id uuid, job_attempt integer, job_requested_by text, lease_owner text,
      lease_expires_at timestamptz, heartbeat_at timestamptz, next_attempt_at timestamptz, job_error text,
      files json, size_report json, preview text, process_note text)`);
    // knex uses `?` placeholders; postgres.js uses $n. pg (under knex) sends a JSON string to a json column as is,
    // while postgres.js would encode the string again, so the adapter hands postgres.js the parsed value instead.
    store = sqlJobStore(async (sql: string, params: unknown[]) => {
      let n = 0;
      const values = params.map((p) => (typeof p === 'string' && /^[{[]/.test(p) ? JSON.parse(p) : p));
      return [
        ...(await h.admin.unsafe(
          sql.replace(/\?/g, () => `$${++n}`),
          values as never[],
        )),
      ];
    });
  });
  afterAll(async () => h?.close());

  const A = '00000000-0000-4000-8000-00000000000a';
  const B = '00000000-0000-4000-8000-00000000000b';
  const J1 = '00000000-0000-4000-8000-0000000000a1';
  const J2 = '00000000-0000-4000-8000-0000000000a2';
  const row = async (id: string) => (await h.admin`SELECT * FROM ka_cosmetic_assets WHERE id = ${id}`)[0]!;

  it('claims once, keeps the lease alive, and refuses writes from a stale runner or an old job id', async () => {
    await h.admin`INSERT INTO ka_cosmetic_assets (id, type, source, job_status, job_id, job_attempt, job_requested_by)
      VALUES (${A}, 'avatar', ${B}, 'queued', ${J1}, 0, 'staff-1')`;
    expect((await store.candidates(T0)).map((c) => c.id)).toEqual([A]);

    const job = await store.claim(A, J1, 'w1', T0);
    expect(job).toMatchObject({ id: A, job_attempt: 1, job_requested_by: 'staff-1', type: 'avatar' });
    // a second runner racing for the same job gets nothing
    expect(await store.claim(A, J1, 'w2', T0)).toBeNull();
    expect(await store.candidates(T0 + 1000)).toEqual([]);

    expect(await store.heartbeat(A, J1, 'w1', T0 + 30_000)).toBe(1);
    expect((await row(A)).lease_expires_at.getTime()).toBe(T0 + 30_000 + JOB.leaseMs);
    expect(await store.heartbeat(A, J1, 'w2', T0 + 30_000)).toBe(0);
    expect(await store.heartbeat(A, J2, 'w1', T0 + 30_000)).toBe(0);

    // the lease runs out: another runner reclaims the job and the first one can no longer write
    const late = T0 + 30_000 + JOB.leaseMs + 1;
    const again = await store.claim(A, J1, 'w2', late);
    expect(again).toMatchObject({ job_attempt: 2 });
    expect(await store.finish(A, J1, 'w1', { files: {}, sizeReport: {}, preview: null, note: 'x' })).toBe(0);
    expect(
      await store.finish(A, J1, 'w2', {
        files: { icon: { sha256: 'a'.repeat(64), width: 96, height: 96, bytes: 1 } },
        sizeReport: { over: false },
        preview: `${'a'.repeat(64)}.webp`,
        note: '處理完成',
      }),
    ).toBe(1);
    const done = await row(A);
    expect(done).toMatchObject({ job_status: 'done', lease_owner: null, process_note: '處理完成' });
    expect(done.files.icon.bytes).toBe(1);
  });

  it('a retry waits for its time; a failure is final; a new job id replaces the old one', async () => {
    await h.admin`INSERT INTO ka_cosmetic_assets (id, type, source, job_status, job_id, job_attempt)
      VALUES (${B}, 'frame', ${A}, 'queued', ${J1}, 0)`;
    await store.claim(B, J1, 'w1', T0);
    expect(await store.retry(B, J1, 'w1', T0 + JOB.backoffMs[0]!, 'HTTP 503')).toBe(1);
    expect(await row(B)).toMatchObject({ job_status: 'queued', job_error: 'HTTP 503', lease_owner: null });
    expect(await store.candidates(T0 + 1)).toEqual([]);
    expect((await store.candidates(T0 + JOB.backoffMs[0]!)).map((c) => c.id)).toEqual([B]);

    // the editor saves new art: a new job id, and the old id can no longer be claimed
    await h.admin`UPDATE ka_cosmetic_assets SET job_id = ${J2}, job_attempt = 0, next_attempt_at = NULL WHERE id = ${B}`;
    expect(await store.claim(B, J1, 'w1', T0 + JOB.backoffMs[0]!)).toBeNull();
    const fresh = await store.claim(B, J2, 'w1', T0 + JOB.backoffMs[0]!);
    expect(fresh).toMatchObject({ job_attempt: 1 });
    expect(await store.fail(B, J2, 'w1', 'icon：too large')).toBe(1);
    expect(await row(B)).toMatchObject({ job_status: 'failed', process_note: '處理失敗：icon：too large' });
    expect(await store.candidates(T0 + 10 * JOB.leaseMs)).toEqual([]);
  });
});
