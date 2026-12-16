import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, uid, type Harness } from './helpers';

describe.skipIf(!process.env.TEST_DATABASE_URL)('candidate receipt shadow preparation (no raw deletion)', () => {
  let h: Harness;
  const cutoff = '2026-12-14 00:00:00.000000+00';
  const expiry = '2026-12-13 00:00:00.123456+00';
  const expiryLater = '2026-12-13 00:00:00.123457+00';
  const typedGroup = 'a'.repeat(64);
  let candidate: string;
  let match: string;
  beforeAll(async () => {
    h = await setup('candidate_shadow');
    const prepared = new URL('../../../supabase/prepared/0045_candidate_receipt_shadow.sql', import.meta.url);
    const script = readFileSync(prepared, 'utf8');
    await expect(h.admin.unsafe(script)).rejects.toThrow(/requires an explicit synthetic candidate fixture/);
    await h.admin.begin(async (tx) => {
      await tx`SET LOCAL "quizman.candidate_shadow_fixture" = 'synthetic'`;
      await tx.unsafe(script);
    });
    candidate = uid();
    match = uid();
    await h.admin`INSERT INTO game.cs_candidate_answers(candidate_id,category_id,normalized_answer,display_answer)
      VALUES(${candidate},'fixture-fruits','果實','果實')`;
  });
  afterAll(async () => h?.close());

  it('copies bounded tie-safe pages, skips noncanonical and orphan evidence, and leaves hot readers unchanged', async () => {
    await h.admin`INSERT INTO game.cs_candidate_receipts(receipt_key,category_id,normalized_answer,match_id,group_hash,expires_at)
      VALUES ('a','fixture-fruits','果實',${match},${typedGroup},${expiry}::text::timestamptz),
             ('b','fixture-fruits','果實',${match},${typedGroup},${expiry}::text::timestamptz),
             ('c','fixture-fruits','果實','legacy-match','legacy-group',${expiryLater}::text::timestamptz),
             ('d','fixture-fruits','孤兒',${match},${typedGroup},${expiryLater}::text::timestamptz),
             ('z','fixture-fruits','果實',${match},${typedGroup},${cutoff}::timestamptz)`;
    const [first] =
      await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${cutoff}::timestamptz,NULL,NULL,1)`;
    expect(first).toMatchObject({ selected_count: 1, copied_count: 1, skipped_count: 0, next_receipt_key: 'a' });
    expect(first?.next_expires_at).toContain('.123456');
    const [second] = await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${cutoff}::timestamptz,
      ${first!.next_expires_at}::text,${first!.next_receipt_key},1)`;
    expect(second).toMatchObject({ selected_count: 1, copied_count: 1, skipped_count: 0, next_receipt_key: 'b' });
    const [third] = await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${cutoff}::timestamptz,
      ${second!.next_expires_at}::text,${second!.next_receipt_key},5)`;
    expect(third).toMatchObject({ selected_count: 2, copied_count: 0, skipped_count: 2, next_receipt_key: 'd' });
    expect(await h.api`SELECT receipt_key FROM game.cs_candidate_receipts ORDER BY receipt_key`).toEqual(
      ['a', 'b', 'c', 'd', 'z'].map((receipt_key) => ({ receipt_key })),
    );
    expect(
      await h.admin`SELECT receipt_key,candidate_id,match_id,encode(group_hash,'hex') AS group_hash
      FROM game.cs_candidate_receipt_shadow ORDER BY receipt_key`,
    ).toEqual(
      ['a', 'b'].map((receipt_key) => ({
        receipt_key,
        candidate_id: candidate,
        match_id: match,
        group_hash: typedGroup,
      })),
    );
    const [replay] =
      await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${cutoff}::timestamptz,NULL,NULL,10)`;
    expect(replay).toMatchObject({ selected_count: 4, copied_count: 0, skipped_count: 2 });
  });

  it('times out instead of silently jumping a locked receipt, then resumes from the same cursor', async () => {
    const isolatedCutoff = '2026-12-12T00:00:00.000000Z';
    await h.admin`INSERT INTO game.cs_candidate_receipts(receipt_key,category_id,normalized_answer,match_id,group_hash,expires_at)
      VALUES('locked','fixture-fruits','果實',${match},${typedGroup},'2026-12-11T00:00:00.012345Z'::timestamptz)`;
    const scan = () =>
      h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${isolatedCutoff}::timestamptz,NULL,NULL,1)`;
    await h.admin.begin(async (tx) => {
      await tx`SELECT 1 FROM game.cs_candidate_receipts WHERE receipt_key='locked' FOR UPDATE`;
      await expect(scan()).rejects.toMatchObject({ code: '55P03' });
    });
    const [retry] = await scan();
    expect(retry).toMatchObject({
      selected_count: 1,
      copied_count: 1,
      skipped_count: 0,
      next_receipt_key: 'locked',
      next_expires_at: '2026-12-11T00:00:00.012345Z',
    });
  });

  it('proves old readers need the hot evidence, even with an exact cold copy', async () => {
    const key = 'legacy-reader-fixture';
    const oldCutoff = '2026-12-10T00:00:00.000000Z';
    const priorMatch = uid();
    const priorGroup = 'c'.repeat(64);
    await h.admin`INSERT INTO game.cs_candidate_receipts(receipt_key,category_id,normalized_answer,match_id,group_hash,expires_at)
      VALUES (${key},'fixture-fruits','果實',${priorMatch},${priorGroup},'2026-12-09T00:00:00.000001Z'::timestamptz)`;
    const [moved] =
      await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${oldCutoff}::timestamptz,NULL,NULL,1)`;
    expect(moved?.copied_count).toBe(1);
    expect(await h.admin`SELECT receipt_key FROM game.cs_candidate_receipt_shadow WHERE receipt_key=${key}`).toEqual([
      { receipt_key: key },
    ]);
    // Demonstration only: roll back the synthetic removal. The shipped legacy query only sees the hot table.
    await expect(
      h.admin.begin(async (tx) => {
        await tx`DELETE FROM game.cs_candidate_receipts WHERE receipt_key=${key}`;
        const [old] = await tx`SELECT
        EXISTS(SELECT 1 FROM game.cs_candidate_receipts WHERE receipt_key=${key}) AS replay,
        EXISTS(SELECT 1 FROM game.cs_candidate_receipts WHERE category_id='fixture-fruits'
          AND normalized_answer='果實' AND match_id=${priorMatch}) AS seen_match,
        EXISTS(SELECT 1 FROM game.cs_candidate_receipts WHERE category_id='fixture-fruits'
          AND normalized_answer='果實' AND group_hash=${priorGroup}) AS seen_group`;
        expect(old).toEqual({ replay: false, seen_match: false, seen_group: false });
        throw new Error('rollback negative compatibility fixture');
      }),
    ).rejects.toThrow('rollback negative compatibility fixture');
    expect(await h.api`SELECT receipt_key FROM game.cs_candidate_receipts WHERE receipt_key=${key}`).toEqual([
      { receipt_key: key },
    ]);
  });

  it('reconciles a delayed receipt behind the cursor without double-counting an overlapping copy', async () => {
    const fixtureCutoff = '2026-12-07 00:00:00+00';
    const exactTime = '2026-12-06 00:00:00.101112+00';
    const priorMatch = uid();
    const nextMatch = uid();
    const group = 'e'.repeat(64);
    const add = (receipt: string, matchId: string) => h.admin`
      INSERT INTO game.cs_candidate_receipts(receipt_key, category_id, normalized_answer, match_id, group_hash, expires_at)
      VALUES (${receipt}, 'fixture-fruits', '果實', ${matchId}, ${group}, ${exactTime}::text::timestamptz)`;
    const counts = () => h.admin`
      WITH evidence AS (
        SELECT receipt_key, match_id, group_hash
        FROM game.cs_candidate_receipts
        WHERE category_id='fixture-fruits' AND normalized_answer='果實' AND group_hash=${group}
        UNION
        SELECT receipt_key, match_id::text, encode(group_hash,'hex')
        FROM game.cs_candidate_receipt_shadow
        WHERE candidate_id=${candidate} AND group_hash=decode(${group},'hex')
      )
      SELECT count(*)::int AS receipts, count(DISTINCT match_id)::int AS matches,
        count(DISTINCT group_hash)::int AS groups
      FROM evidence`;
    await add('fixture-z-arrived-first', priorMatch);
    const [page] =
      await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${fixtureCutoff}::timestamptz,NULL,NULL,1)`;
    expect(page).toMatchObject({ selected_count: 1, copied_count: 1, next_receipt_key: 'fixture-z-arrived-first' });
    expect(await counts()).toEqual([{ receipts: 1, matches: 1, groups: 1 }]);

    await add('fixture-a-arrived-late', nextMatch);
    const [resume] = await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(
      ${fixtureCutoff}::timestamptz,${page!.next_expires_at}::text,${page!.next_receipt_key},1)`;
    expect(resume).toMatchObject({ selected_count: 0, copied_count: 0 });
    expect(
      await h.admin`SELECT 1 FROM game.cs_candidate_receipt_shadow WHERE receipt_key='fixture-a-arrived-late'`,
    ).toEqual([]);
    expect(await counts()).toEqual([{ receipts: 2, matches: 2, groups: 1 }]);

    const [reconcile] =
      await h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${fixtureCutoff}::timestamptz,NULL,NULL,10)`;
    expect(reconcile).toMatchObject({ selected_count: 2, copied_count: 1, skipped_count: 0 });
    expect(await counts()).toEqual([{ receipts: 2, matches: 2, groups: 1 }]);
    await expect(
      h.admin.begin(async (tx) => {
        await tx`DELETE FROM game.cs_candidate_receipts
          WHERE receipt_key IN ('fixture-z-arrived-first', 'fixture-a-arrived-late')`;
        const [evidence] = await tx`SELECT count(*)::int AS receipts, count(DISTINCT match_id)::int AS matches,
          count(DISTINCT group_hash)::int AS groups FROM game.cs_candidate_receipt_shadow
          WHERE candidate_id=${candidate} AND group_hash=decode(${group},'hex')`;
        expect(evidence).toEqual({ receipts: 2, matches: 2, groups: 1 });
        throw new Error('rollback delayed-delivery fixture');
      }),
    ).rejects.toThrow('rollback delayed-delivery fixture');
    expect(
      await h.api`SELECT count(*)::int AS receipts FROM game.cs_candidate_receipts
      WHERE receipt_key IN ('fixture-z-arrived-first','fixture-a-arrived-late')`,
    ).toEqual([{ receipts: 2 }]);
  });

  it('rolls back a page on a mismatch and refuses unauthorized or unbounded calls', async () => {
    await h.admin`INSERT INTO game.cs_candidate_receipts(receipt_key,category_id,normalized_answer,match_id,group_hash,expires_at)
      VALUES('0-new','fixture-fruits','果實',${match},${typedGroup},${expiry}::text::timestamptz)`;
    await h.admin`UPDATE game.cs_candidate_receipt_shadow SET group_hash=decode(repeat('b',64),'hex') WHERE receipt_key='a'`;
    await expect(
      h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${cutoff}::timestamptz,NULL,NULL,10)`,
    ).rejects.toThrow(/shadow receipt conflict/);
    expect(await h.admin`SELECT 1 FROM game.cs_candidate_receipt_shadow WHERE receipt_key='0-new'`).toEqual([]);
    expect(await h.api`SELECT 1 FROM game.cs_candidate_receipts WHERE receipt_key='0-new'`).toHaveLength(1);
    await expect(
      h.admin`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${cutoff}::timestamptz,NULL,NULL,501)`,
    ).rejects.toThrow(/invalid candidate shadow batch/);
    await expect(
      h.api`SELECT * FROM cleanup.copy_candidate_receipt_shadow(${cutoff}::timestamptz,NULL,NULL,1)`,
    ).rejects.toMatchObject({ code: '42501' });
  });
});
