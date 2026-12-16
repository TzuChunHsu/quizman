import { DEFAULT_CONFIG } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processDeletions } from '../src/jobs/tasks';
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
