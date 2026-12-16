import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processDeletions } from '../src/jobs/tasks';
import { deliverRealtimeDeletions } from '../src/services/deletion-realtime-outbox';
import { requestAction } from '../src/services/admin';
import {
  changeNickname,
  ensureGuestEconomy,
  ensureProfile,
  patchSettings,
  requestDeletion,
  type ProfileRow,
} from '../src/services/profiles';
import { setShowcase } from '../src/services/stats';
import { call, publishSynthetic, setup, token, uid, type Harness } from './helpers';

describe.skipIf(!process.env.TEST_DATABASE_URL)('account deletion write boundary', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup('account_deletion_boundary');
    await publishSynthetic(h, { releaseId: 'deletion-fixture-release', seq: 1 });
  });
  afterAll(async () => h?.close());

  async function awaitBlockedWrite(pattern: string) {
    for (let i = 0; i < 100; i++) {
      const [activity] = await h.admin`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${pattern}
      `;
      if (activity) return;
      await new Promise((done) => setTimeout(done, 20));
    }
    throw new Error('the profile mutation did not wait behind the tombstone transaction');
  }

  it('scrubs the public profile at acknowledgment and queues exactly one tombstone under concurrent requests', async () => {
    const user = uid();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, showcase, settings)
      VALUES (${user}, 'fixture name', 'fixture alias', ARRAY['right_100'], '{"compact":true}'::jsonb)`;
    const ask = () => h.api.begin((tx) => requestDeletion(tx, user, h.clock.now()));
    await Promise.all([ask(), ask()]);
    const [profile] = await h.admin`SELECT nickname, public_alias, showcase, settings, deleted_at
      FROM game.profiles WHERE user_id = ${user}`;
    expect(profile).toMatchObject({
      nickname: '已刪除玩家',
      public_alias: 'deleted',
      showcase: [],
      settings: {},
      deleted_at: new Date(h.clock.now()),
    });
    expect(await h.admin`SELECT op FROM ops.projection_outbox WHERE entity_id = ${user}`).toEqual([
      { op: 'TOMBSTONE' },
    ]);
    expect(await h.admin`SELECT status FROM ops.account_deletion_jobs WHERE user_id = ${user}`).toEqual([
      { status: 'PENDING' },
    ]);
    const bearer = await token(h, user);
    expect((await call(h, 'PATCH', '/v1/me/settings', { token: bearer, body: {} })).status).toBe(401);
  });

  it('atomically stores the exact friend room or ranked target, without capturing credentials', async () => {
    for (const kind of ['FRIEND', 'QUEUE', 'RANKED'] as const) {
      const user = uid();
      const lock = uid();
      const room = uid();
      const match = uid();
      const ref = kind === 'FRIEND' ? room : 'ranked:TEXT_ENTRY';
      const paired = kind === 'QUEUE' ? null : match;
      await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'fixture', ${user})`;
      await h.admin`INSERT INTO game.activity_reservations
        (user_id, lock_id, kind, ref_id, answer_mode, match_id, state, session_id, expires_at)
        VALUES (${user}, ${lock}, ${kind === 'QUEUE' ? 'QUEUE' : 'MATCH'}, ${ref}, 'TEXT_ENTRY',
          ${paired}, ${kind === 'QUEUE' ? 'MATCHMAKING' : 'IN_MATCH'}, 'fixture-session-secret', now() + interval '10 minutes')`;
      // Failure after enqueuing must roll back the tombstone, cancellation and captured intent.
      await expect(
        h.api.begin(async (tx) => {
          await requestDeletion(tx, user, h.clock.now());
          throw new Error('forced rollback');
        }),
      ).rejects.toThrow('forced rollback');
      const captured = () => h.admin`SELECT * FROM ops.account_deletion_realtime_outbox WHERE user_id = ${user}`;
      expect(await captured()).toEqual([]);
      expect(await h.admin`SELECT deleted_at FROM game.profiles WHERE user_id = ${user}`).toEqual([
        { deleted_at: null },
      ]);
      const remove = () => h.api.begin((tx) => requestDeletion(tx, user, h.clock.now()));
      await Promise.all([remove(), remove()]);
      const notices = await captured();
      expect(notices).toHaveLength(kind === 'RANKED' ? 2 : 1);
      if (kind === 'RANKED')
        expect(notices).toContainEqual(
          expect.objectContaining({
            lock_id: lock,
            target_kind: 'QUEUE',
            target_ref: 'TEXT_ENTRY',
          }),
        );
      expect(notices).toContainEqual(
        expect.objectContaining({
          lock_id: lock,
          target_kind: kind === 'QUEUE' ? 'QUEUE' : 'ROOM',
          target_ref: kind === 'FRIEND' ? room : kind === 'RANKED' ? match : 'TEXT_ENTRY',
        }),
      );
      expect(JSON.stringify(notices)).not.toContain('fixture-session-secret');
      expect(await h.admin`SELECT state FROM game.activity_reservations WHERE user_id = ${user}`).toEqual([
        { state: 'CANCELLED' },
      ]);
    }
  });

  it('uses the ranked target that commits while deletion waits on the reservation', async () => {
    const user = uid(),
      match = uid(),
      lock = uid();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'race fixture', ${user})`;
    await h.admin`INSERT INTO game.activity_reservations
      (user_id, lock_id, kind, ref_id, answer_mode, state, expires_at)
      VALUES (${user}, ${lock}, 'QUEUE', 'ranked:MULTIPLE_CHOICE', 'MULTIPLE_CHOICE', 'MATCHMAKING', now() + interval '10 minutes')`;
    let deleting: ReturnType<typeof requestDeletion> | undefined;
    await h.admin.begin(async (tx) => {
      await tx`UPDATE game.activity_reservations SET kind = 'MATCH', state = 'IN_MATCH', match_id = ${match}
        WHERE user_id = ${user} AND lock_id = ${lock}`;
      deleting = h.api.begin((apiTx) => requestDeletion(apiTx, user, h.clock.now()));
      await awaitBlockedWrite('%FROM game.activity_reservations%FOR UPDATE%');
    });
    await expect(deleting).resolves.toEqual({ status: 'PENDING' });
    expect(
      await h.admin`SELECT lock_id, target_kind, target_ref FROM ops.account_deletion_realtime_outbox
      WHERE user_id = ${user} ORDER BY target_kind`,
    ).toEqual([
      { lock_id: lock, target_kind: 'QUEUE', target_ref: 'MULTIPLE_CHOICE' },
      { lock_id: lock, target_kind: 'ROOM', target_ref: match },
    ]);
  });

  it('preserves account deletion before the additive migration and denies public outbox reads after it', async () => {
    const user = uid(),
      room = uid();
    await expect(
      h.admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE authenticated`;
        return tx`SELECT * FROM ops.account_deletion_realtime_outbox`;
      }),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      h.admin.begin(async (tx) => {
        await tx`DROP TABLE ops.account_deletion_realtime_outbox`;
        await tx`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'mixed fixture', ${user})`;
        await tx`INSERT INTO game.activity_reservations (user_id, kind, ref_id, state, expires_at)
        VALUES (${user}, 'ROOM', ${room}, 'LOBBY', now() + interval '10 minutes')`;
        await tx`SET LOCAL ROLE ka_api`;
        expect(await requestDeletion(tx, user, h.clock.now())).toEqual({ status: 'PENDING' });
        expect(await tx`SELECT state FROM game.activity_reservations WHERE user_id = ${user}`).toEqual([
          { state: 'CANCELLED' },
        ]);
        throw new Error('rollback schema experiment');
      }),
    ).rejects.toThrow('rollback schema experiment');
  });

  it('leases a notice before calling transport and clears only an exact successful acknowledgement', async () => {
    const user = uid(),
      room = uid(),
      lock = uid();
    const now = h.clock.now();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'outbox fixture', ${user})`;
    await h.admin`INSERT INTO game.activity_reservations (user_id, lock_id, kind, ref_id, state, expires_at)
      VALUES (${user}, ${lock}, 'ROOM', ${room}, 'LOBBY', now() + interval '10 minutes')`;
    await h.api.begin((tx) => requestDeletion(tx, user, now));
    const expected = { userId: user, lockId: lock, kind: 'ROOM', ref: room };
    const options = { userId: user, limit: 1 };
    let inspected = false;
    const rejected = await deliverRealtimeDeletions(
      h.api,
      now,
      async (notice) => {
        expect(notice).toEqual(expected);
        const parallel = await deliverRealtimeDeletions(
          h.api,
          now,
          async () => {
            throw new Error('concurrent worker should not claim a live lease');
          },
          options,
        );
        expect(parallel.claimed).toBe(0);
        inspected = true;
        return { ...notice, ref: uid(), status: 'REVOKED' };
      },
      options,
    );
    expect(inspected).toBe(true);
    expect(rejected).toEqual({ claimed: 1, acknowledged: 0 });
    expect(
      await h.admin`SELECT attempts, retry_at FROM ops.account_deletion_realtime_outbox WHERE user_id = ${user}`,
    ).toEqual([{ attempts: 1, retry_at: new Date(now + 60_000) }]);
    const retried = await deliverRealtimeDeletions(
      h.api,
      now + 60_000,
      async (notice) => ({ ...notice, status: 'REVOKED' }),
      options,
    );
    expect(retried).toEqual({ claimed: 1, acknowledged: 1 });
    expect(await h.admin`SELECT 1 FROM ops.account_deletion_realtime_outbox WHERE user_id = ${user}`).toEqual([]);
  });

  it('retains exhausted notices and does not let a late acknowledgement erase a newer claim', async () => {
    const user = uid(),
      room = uid(),
      lock = uid();
    const now = h.clock.now();
    await h.admin`INSERT INTO ops.account_deletion_realtime_outbox
      (user_id, lock_id, target_kind, target_ref, queued_at, retry_at, attempts)
      VALUES (${user}, ${lock}, 'ROOM', ${room}, ${new Date(now)}, ${new Date(now)}, 10)`;
    const options = { userId: user, limit: 1 };
    let newer: { claimed: number; acknowledged: number } | undefined;
    const older = await deliverRealtimeDeletions(
      h.api,
      now,
      async (notice) => {
        // The first individual try is leased for fifteen minutes near the retry cap.
        newer = await deliverRealtimeDeletions(
          h.api,
          now + 900_000,
          async () => {
            throw new Error('fixture transport unavailable');
          },
          options,
        );
        return { ...notice, status: 'REVOKED' };
      },
      options,
    );
    expect(newer).toEqual({ claimed: 1, acknowledged: 0 });
    expect(older).toEqual({ claimed: 1, acknowledged: 0 });
    const exhausted = await deliverRealtimeDeletions(
      h.api,
      now + 1_800_000,
      async () => {
        throw new Error('exhausted delivery must not send');
      },
      options,
    );
    expect(exhausted).toEqual({ claimed: 0, acknowledged: 0 });
    expect(await h.admin`SELECT attempts FROM ops.account_deletion_realtime_outbox WHERE user_id = ${user}`).toEqual([
      { attempts: 12 },
    ]);
  });

  it('rejects late writers even after the cleanup job has already finished', async () => {
    const user = uid();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'fixture name', 'old alias')`;
    await h.admin`INSERT INTO game.player_awards (user_id, award_id, kind, definition_version, unlocked_at)
      VALUES (${user}, 'topic_mastery_1', 'ACHIEVEMENT', 1, now())`;
    await h.api.begin((tx) => requestDeletion(tx, user, h.clock.now()));
    await processDeletions(h.api, h.clock.now());
    for (const mutate of [
      () => h.api.begin((tx) => changeNickname(tx, DEFAULT_CONFIG, user, 'Late Player', h.clock.now())),
      () => h.api.begin((tx) => patchSettings(tx, user, { compact: true })),
      () => h.api.begin((tx) => setShowcase(tx, user, ['topic_mastery_1'])),
    ]) {
      await expect(mutate()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    }
    const [profile] =
      await h.admin`SELECT nickname, public_alias, settings, showcase FROM game.profiles WHERE user_id = ${user}`;
    expect(profile).toEqual({ nickname: '已刪除玩家', public_alias: 'deleted', settings: {}, showcase: [] });
    expect(await h.admin`SELECT op FROM ops.projection_outbox WHERE entity_id = ${user}`).toEqual([
      { op: 'TOMBSTONE' },
    ]);
  });

  it('does not recreate credits when guest linking races a tombstone', async () => {
    const user = uid();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest)
      VALUES (${user}, 'fixture guest', 'guest alias', true)`;
    let linked: Promise<{ code?: string } | null> | undefined;
    await h.admin.begin(async (tx) => {
      // Hold the row after tombstoning so the in-flight upsert sees the old live guest before it waits to write.
      await requestDeletion(tx, user, h.clock.now());
      const identity = await h.deps.auth.verify(await token(h, user));
      if (!identity) throw new Error('test auth failed');
      linked = ensureProfile(h.api, DEFAULT_CONFIG, identity, h.rng, h.clock.now()).then(
        () => null,
        (e: { code?: string }) => e,
      );
      await awaitBlockedWrite('%ON CONFLICT (user_id) DO UPDATE SET is_guest%');
    });
    await expect(linked).resolves.toMatchObject({ code: 'UNAUTHORIZED' });
    const [profile] = await h.admin`SELECT is_guest FROM game.profiles WHERE user_id = ${user}`;
    expect(profile?.is_guest).toBe(true);
    expect(await h.admin`SELECT 1 FROM economy.wallets WHERE user_id = ${user}`).toHaveLength(0);
  });

  it('blocks economy initialization that started with a now-deleted guest profile snapshot', async () => {
    const user = uid();
    const [stale] = await h.admin<ProfileRow[]>`INSERT INTO game.profiles (user_id, nickname, public_alias, is_guest)
      VALUES (${user}, 'fixture guest', 'guest alias', true) RETURNING *`;
    await h.api.begin((tx) => requestDeletion(tx, user, h.clock.now()));
    await expect(ensureGuestEconomy(h.api, DEFAULT_CONFIG, stale!, h.clock.now())).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(await h.admin`SELECT 1 FROM economy.wallets WHERE user_id = ${user}`).toHaveLength(0);
  });

  it('does not let an in-flight support nickname reset rename a deleted player', async () => {
    const user = uid();
    const support = uid();
    await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${user}, 'old nickname', 'old alias')`;
    await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${support}, 'SUPPORT')`;
    let reset: Promise<{ code?: string } | null> | undefined;
    await h.admin.begin(async (tx) => {
      await requestDeletion(tx, user, h.clock.now());
      reset = requestAction(
        h.api,
        {
          action: 'nickname_reset',
          targetId: user,
          reason: 'Synthetic reset for regression',
          params: {},
          requestedBy: support,
          idempotencyKey: uid(),
        },
        { now: h.clock.now(), rng: h.rng },
      ).then(
        () => null,
        (e: { code?: string }) => e,
      );
      await awaitBlockedWrite('%UPDATE game.profiles SET nickname =%nickname_free_change = true%');
    });
    await expect(reset).resolves.toMatchObject({ code: 'NOT_FOUND' });
    const [profile] = await h.admin`SELECT nickname FROM game.profiles WHERE user_id = ${user}`;
    expect(profile?.nickname).toBe('已刪除玩家');
    expect(
      await h.admin`SELECT 1 FROM ops.audit_log WHERE target = ${user} AND action LIKE '%nickname_reset'`,
    ).toHaveLength(0);
  });
});
