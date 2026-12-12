import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { signedMediaUrl } from '../src/services/content';
import {
  ANSWER_ARCHIVE_DAYS,
  ARCHIVE_MAX_ATTEMPTS,
  archiveSoloAnswers,
  readArchiveObject,
  restoreArchiveObject,
  type ArchiveStore,
} from '../src/jobs/archive';
import { runScheduled } from '../src/jobs/tasks';
import { call, publishSynthetic, setup, type Harness } from './helpers';

const DAY = 86_400_000;
const MEDIA = { baseUrl: 'https://api.test', secret: 'm'.repeat(32), ttlMs: 60_000 };
let h: Harness;
let release: string;
let variants: string[];
const objects = new Map<string, Uint8Array>();
let tamper: ((b: Uint8Array) => Uint8Array) | null = null;
const store: ArchiveStore = {
  async put(key, body) {
    objects.set(key, body);
  },
  async get(key) {
    const b = objects.get(key);
    return b ? (tamper ? tamper(b) : b) : null;
  },
};

beforeAll(async () => {
  h = await setup('archive', {
    overrides: {
      media: MEDIA,
      mediaStore: { get: async (k) => (objects.has(k) ? { body: objects.get(k)!, contentType: 'x' } : null) },
    },
  });
  await publishSynthetic(h, { releaseId: 'arch-1', seq: 1 });
  release = (await h.admin<{ release_id: string }[]>`SELECT release_id FROM content.releases LIMIT 1`)[0]!.release_id;
  variants = (
    await h.admin<{ variant_id: string }[]>`SELECT variant_id::text FROM content.answer_variants LIMIT 12`
  ).map((r) => r.variant_id);
});
afterAll(async () => h?.close());
beforeEach(async () => {
  tamper = null;
  objects.clear();
  await h.admin`DELETE FROM ops.archive_batches`;
});

/** A finished (or cancelled) run that ended `daysAgo` days ago, with `answers` answer rows of every kind. */
async function endedRun(daysAgo: number, answers: number, state: 'FINISHED' | 'CANCELLED' = 'FINISHED') {
  const user = randomUUID();
  const run = randomUUID();
  const ended = new Date(h.clock.now() - daysAgo * DAY - 123);
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'p', ${`a${user.slice(0, 8)}`})`;
  await h.admin`
    INSERT INTO game.solo_runs (run_id, user_id, mode, answer_mode, release_id, config_hash, ruleset, state,
                                engine_state, started_at, finished_at, score, correct)
    VALUES (${run}, ${user}, 'CLASSIC', 'MULTIPLE_CHOICE', ${release}, 'test', 'test', ${state}, '{}'::jsonb,
            ${ended}, ${ended}, 4200, ${answers})`;
  for (let i = 0; i < answers; i++) {
    await h.admin`
      INSERT INTO game.solo_question_plan (run_id, question_index, variant_id, question_id, fact_family_id, difficulty,
                                           category, limit_ms)
      VALUES (${run}, ${i}, ${variants[i % variants.length]!}, ${randomUUID()}, ${randomUUID()}, 'EASY', 'c', 10000)`;
    const kind = ['OPTION', 'TEXT', 'PASS', 'TIMEOUT'][i % 4]!;
    // microsecond timestamps, quotes and non-ASCII text survive the round trip
    await h.admin`
      INSERT INTO game.solo_answers (run_id, question_index, answer_kind, option_id, private_text, matched, is_correct,
                                     received_at, elapsed_ms, request_id)
      VALUES (${run}, ${i}, ${kind}, ${kind === 'OPTION' ? 'B' : null}, ${kind === 'TEXT' ? '台北 "101"' : null},
              ${kind === 'TEXT' ? 'taipei' : null}, ${i % 3 === 0},
              ${ended}::timestamptz - make_interval(secs => ${i} + 0.123456), ${i * 1000 + 7}, ${`req-${run}-${i}`})`;
  }
  return run;
}

const answersOf = async (runs: string[]) =>
  (
    await h.admin<{ j: string }[]>`
      SELECT row_to_json(a)::text AS j FROM game.solo_answers a WHERE run_id IN ${h.admin(runs)}
      ORDER BY run_id, question_index`
  ).map((r) => r.j);

it('archives answers of runs ended over 180 days ago, verifies them, removes them, and restores them exactly', async () => {
  const old = [await endedRun(ANSWER_ARCHIVE_DAYS + 10, 9), await endedRun(ANSWER_ARCHIVE_DAYS + 5, 5)];
  const cancelled = await endedRun(ANSWER_ARCHIVE_DAYS + 3, 0, 'CANCELLED');
  const recent = await endedRun(ANSWER_ARCHIVE_DAYS - 1, 4);
  const before = await answersOf(old);
  expect(before).toHaveLength(14);

  const res = await archiveSoloAnswers(h.api, store, h.clock.now());
  expect(res).toEqual({ batches: 1, rows: 14, errors: 0 });
  expect(await answersOf(old)).toHaveLength(0);
  expect(await answersOf([recent])).toHaveLength(4);
  // scores, results and the plan stay; only answer details leave PostgreSQL
  const [runs] = await h.admin<{ n: number }[]>`
    SELECT count(*)::int AS n FROM game.solo_runs WHERE run_id IN ${h.admin([...old, cancelled])} AND score = 4200`;
  expect(runs!.n).toBe(3);

  const [batch] = await h.admin<
    { status: string; object_key: string; row_count: number; content_sha256: string; run_ids: string[] }[]
  >`SELECT status, object_key, row_count, content_sha256, run_ids::text[] AS run_ids FROM ops.archive_batches`;
  expect(batch).toMatchObject({ status: 'PURGED', row_count: 14 });
  expect(batch!.object_key).toMatch(/^archive\/solo_answers\/v1\/\d{4}\/\d{2}\/[0-9a-f-]+\.ndjson\.gz$/);
  expect(batch!.run_ids.sort()).toEqual([...old, cancelled].sort());
  expect([...objects.keys()]).toEqual([batch!.object_key]);

  // nothing more to do; the recent run waits until it is 180 days old
  expect(await archiveSoloAnswers(h.api, store, h.clock.now())).toEqual({ batches: 0, rows: 0, errors: 0 });

  const object = objects.get(batch!.object_key)!;
  const parsed = await readArchiveObject(object, batch!.content_sha256);
  expect(parsed.header).toMatchObject({ table: 'game.solo_answers', rowCount: 14 });
  const restored = await restoreArchiveObject(h.api, object, batch!.content_sha256);
  expect(restored).toMatchObject({ inserted: 14, rows: 14 });
  expect(await answersOf(old)).toEqual(before);
  // restoring twice changes nothing
  expect((await restoreArchiveObject(h.api, object, batch!.content_sha256)).inserted).toBe(0);
  await expect(restoreArchiveObject(h.api, object, '0'.repeat(64))).rejects.toThrow(/hash mismatch/);
  await h.admin`DELETE FROM game.solo_answers WHERE run_id IN ${h.admin(old)}`;
});

it('removes nothing when the stored object does not read back the same, and stops after repeated failures', async () => {
  const run = await endedRun(ANSWER_ARCHIVE_DAYS + 20, 6);
  const before = await answersOf([run]);
  tamper = (b) => {
    const c = new Uint8Array(b);
    c[c.length - 9] = (c[c.length - 9]! + 1) % 256;
    return c;
  };
  for (let i = 1; i <= ARCHIVE_MAX_ATTEMPTS; i++) {
    const res = await archiveSoloAnswers(h.api, store, h.clock.now());
    expect(res).toMatchObject({ errors: 1, rows: 0 });
    const [b] = await h.admin<{ attempts: number; status: string }[]>`SELECT attempts, status FROM ops.archive_batches`;
    expect(b).toEqual({ attempts: i, status: i < ARCHIVE_MAX_ATTEMPTS ? 'PENDING' : 'FAILED' });
  }
  expect(await answersOf([run])).toEqual(before);
  // a failed batch pauses archiving until a person looks at it
  tamper = null;
  expect(await archiveSoloAnswers(h.api, store, h.clock.now())).toMatchObject({ skipped: 'failed_batch' });
  expect(await answersOf([run])).toEqual(before);
  await h.admin`DELETE FROM ops.archive_batches`;
  // once cleared, a clean read-back archives the run
  expect(await archiveSoloAnswers(h.api, store, h.clock.now())).toMatchObject({ rows: 6, errors: 0 });
});

it('removes nothing when a live row changed after the object was written', async () => {
  const run = await endedRun(ANSWER_ARCHIVE_DAYS + 30, 4);
  const before = await answersOf([run]);
  // change a live row between write and compare: the object no longer matches
  const realPut = store.put;
  store.put = async (key, body, meta) => {
    await realPut(key, body, meta);
    await h.admin`UPDATE game.solo_answers SET elapsed_ms = elapsed_ms + 1 WHERE run_id = ${run} AND question_index = 0`;
  };
  try {
    const res = await archiveSoloAnswers(h.api, store, h.clock.now());
    expect(res).toMatchObject({ errors: 1, rows: 0 });
  } finally {
    store.put = realPut;
  }
  const [b] = await h.admin<{ last_error: string }[]>`SELECT last_error FROM ops.archive_batches`;
  expect(b!.last_error).toMatch(/does not match live rows/);
  expect(await answersOf([run])).toHaveLength(before.length);
  // the retry writes a fresh object from the current rows and succeeds
  expect(await archiveSoloAnswers(h.api, store, h.clock.now())).toMatchObject({ rows: 4, errors: 0 });
});

it('runs as a scheduler step and does nothing without archive storage', async () => {
  await endedRun(ANSWER_ARCHIVE_DAYS + 40, 3);
  expect(await archiveSoloAnswers(h.api, null, h.clock.now())).toEqual({ skipped: 'no_store' });
  const res = (await runScheduled(h.api, h.clock.now(), () => {}, { archiveStore: store })) as Record<string, unknown>;
  expect(res.archive).toMatchObject({ batches: 1, rows: 3 });
});

it('never serves an archive object through the media link, even with a valid signature', async () => {
  objects.set('archive/solo_answers/v1/2026/01/x.ndjson.gz', new Uint8Array([1, 2, 3]));
  const url = new URL(await signedMediaUrl(MEDIA, 'archive/solo_answers/v1/2026/01/x.ndjson.gz', h.clock.now()));
  const res = await call(h, 'GET', url.pathname + url.search);
  expect(res.status).toBe(404);
});
