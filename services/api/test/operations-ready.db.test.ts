/**
 * Operations-ready (migration 0060): achievement reward claims, daily and weekly missions, the lobby notices with a
 * home banner and a login popup, and unlock-only shop items. Rewards land in the append-only ledgers once, guests
 * never receive 汪鑽, and nothing here trusts a client-sent amount.
 */
import { ACHIEVEMENTS, type AchievementDef, type MissionDef } from '@ka/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticPublishBody, TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { clearConfigCache, loadActiveConfig } from '../src/services/config-provider';
import { progressMissions } from '../src/services/missions';
import { publish } from '../src/services/releases';
import { call, idemKey, setup, token, uid, type Harness } from './helpers';

let h: Harness;
const RELEASE = 'r-ops-1';
const POPUP = '6f1d0c5e-0060-4a00-8000-0000000000a1';
const BANNER = '6f1d0c5e-0060-4a00-8000-0000000000a2';
const PLAIN = '6f1d0c5e-0060-4a00-8000-0000000000a3';

const achievement = (id: string, reward: AchievementDef['reward'], sort: number): AchievementDef => ({
  id,
  version: 1,
  category: 'NEWCOMER',
  rarity: 'rare',
  title: id,
  description: '測試用成就',
  iconAssetId: '',
  hidden: false,
  condition: { metric: 'games', scope: 'ALL', target: 1 },
  reward,
  sort,
});

const mission = (missionId: string, period: 'DAILY' | 'WEEKLY', reward: MissionDef['reward']): MissionDef => ({
  missionId,
  period,
  title: missionId,
  description: '',
  metric: 'games',
  scope: 'ANY',
  target: 1,
  reward,
  weight: 10,
  guests: true,
});

beforeAll(async () => {
  h = await setup('operations_ready', { start: Date.parse('2027-01-06T04:00:00Z') });
  const b = await syntheticPublishBody(
    {
      releaseId: RELEASE,
      seq: 1,
      config: {
        ...TEST_CONFIG_LAYER,
        flags: { missions: true, achievementRewards: true },
        missions: { dailyCount: 1, weeklyCount: 1, weeklyDesignatedItems: ['frame_chalk'] },
      },
    },
    { expectedActive: null },
  );
  const m = b.manifest as typeof b.manifest & Record<string, unknown>;
  // the built-in achievements are on record as published, so a release may add to them but never drop them
  m.achievements = [
    ...ACHIEVEMENTS.map((a) => ({
      ...a,
      reward: null, // their launch items live in the real catalog, not in this synthetic release
    })),
    achievement('ops_coins', { coins: 100, credits: 1 }, 10),
    achievement('ops_gems', { coins: 50, gems: 5, items: ['title_scholar'] }, 20),
  ];
  m.missions = [mission('ops_daily', 'DAILY', { coins: 30 }), mission('ops_weekly', 'WEEKLY', { coins: 60, gems: 2 })];
  const ends = new Date(h.clock.now() + 14 * 86_400_000).toISOString();
  (m as Record<string, unknown>).announcements = [
    { announcementId: PLAIN, title: '一般公告', body: '內容', priority: 90 },
    { announcementId: BANNER, title: '大廳橫幅', body: '內容', homeBanner: true, actionScreen: 'MISSIONS' },
    { announcementId: POPUP, title: '登入彈窗', body: '內容', popup: true, endsAt: ends },
  ];
  shopUnlockOnly(m);
  const { canonicalJson, sha256 } = await import('@ka/shared');
  const body = { ...b, manifest: m, manifestHash: await sha256(canonicalJson(m)) };
  await publish(h.api, body as never, {
    poolGate: 'warn',
    reuseContentBanks: false,
    activate: { expectedActive: null },
    actor: 'test',
    now: h.clock.now(),
  }).catch((e: { details?: unknown }) => {
    throw new Error(`publish rejected: ${JSON.stringify(e.details)}`);
  });
  clearConfigCache();
});
afterAll(async () => h?.close());

/** An achievement-only frame: no price, never on a shelf. */
function shopUnlockOnly(m: Record<string, unknown>) {
  const items = m.shopItems as Record<string, unknown>[];
  items.push({
    itemId: 'frame_legend',
    type: 'frame',
    name: '傳說框',
    description: '',
    rarity: 'legendary',
    priceVersion: 1,
    assetId: 'frame_legend',
    sort: 9,
    isDefault: false,
    bundleItems: [],
    unlockOnly: true,
    acquisition: ['ACHIEVEMENT'],
  });
}

async function player(guest = false) {
  const userId = uid();
  const tok = await token(h, userId, { guest });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { userId, tok };
}

const unlock = (userId: string, awardId: string) =>
  h.admin`INSERT INTO game.player_awards (user_id, award_id, kind, definition_version, unlocked_at, source_event,unlock_release_id,definition_snapshot)
          SELECT ${userId}, ${awardId}, 'ACHIEVEMENT', 1, ${new Date(h.clock.now())}, 'test',release_id,d FROM content.release_catalogs CROSS JOIN LATERAL jsonb_array_elements(payload) d WHERE release_id=${RELEASE} AND kind='ACHIEVEMENTS' AND d->>'id'=${awardId}`;

const ledger = (userId: string, source: string) =>
  h.admin<{ currency: string; amount: number }[]>`
    SELECT currency, sum(delta)::int AS amount FROM economy.ledger
    WHERE user_id = ${userId} AND source_type = ${source} GROUP BY currency ORDER BY currency`;

async function gameFinished(userId: string, key: string) {
  const { config } = await loadActiveConfig(h.api, h.clock.now());
  return h.api.begin((tx) =>
    progressMissions(tx, config, userId, key, { mode: 'CLASSIC', increments: { games: 1 } }, h.clock.now()),
  );
}

describe('achievement rewards', () => {
  it('does not offer an unlock without an earned snapshot', async () => {
    const p = await player();
    await h.admin`INSERT INTO game.player_awards(user_id,award_id,kind,definition_version,unlocked_at,source_event) VALUES(${p.userId},'ops_coins','ACHIEVEMENT',1,now(),'test')`;
    const view = await call(h, 'GET', '/v1/me/achievements', { token: p.tok });
    expect(view.body.data.claimableCount).toBe(0);
    expect(view.body.data.achievements).toContainEqual(
      expect.objectContaining({ id: 'ops_coins', state: 'UNLOCKED', claimable: false }),
    );
  });
  it('keeps a broken item unpaid without rolling back unrelated claim-all rewards', async () => {
    const p = await player();
    await unlock(p.userId, 'ops_coins');
    await h.admin`INSERT INTO game.player_awards (user_id,award_id,kind,definition_version,unlocked_at,source_event,unlock_release_id,definition_snapshot)
 SELECT ${p.userId},'ops_gems','ACHIEVEMENT',1,now(),'test',release_id,jsonb_set(d,'{reward,items}','["missing_item"]'::jsonb) FROM content.release_catalogs CROSS JOIN LATERAL jsonb_array_elements(payload) d WHERE release_id=${RELEASE} AND kind='ACHIEVEMENTS' AND d->>'id'='ops_gems'`;
    const single = await call(h, 'POST', '/v1/me/achievements/ops_gems/claim', { token: p.tok, idem: idemKey() });
    expect(single.body.error?.details).toMatchObject({ reason: 'ITEM_UNAVAILABLE' });
    expect(await ledger(p.userId, 'ACHIEVEMENT')).toEqual([]);
    const claim = () => call(h, 'POST', '/v1/me/achievements/claim-all', { token: p.tok, idem: idemKey() });
    const result = await claim();
    expect(result.body.data).toMatchObject({
      claimed: [{ awardId: 'ops_coins', coins: 100 }],
      unavailable: ['ops_gems'],
    });
    expect((await claim()).body.data.claimed).toEqual([]);
    expect(await ledger(p.userId, 'ACHIEVEMENT')).toEqual([{ currency: 'coins', amount: 100 }]);
  });
  it('pays an unlocked achievement once, and replays the same claim without paying again', async () => {
    const p = await player();
    const locked = await call(h, 'POST', '/v1/me/achievements/ops_coins/claim', { token: p.tok, idem: idemKey() });
    expect(locked.body.error?.code).toBe('INVALID_STATE');
    await unlock(p.userId, 'ops_coins');
    const view = await call(h, 'GET', '/v1/me/achievements', { token: p.tok });
    expect(view.body.data.claimableCount).toBe(1);
    const key = idemKey();
    const first = await call(h, 'POST', '/v1/me/achievements/ops_coins/claim', { token: p.tok, idem: key });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ awardId: 'ops_coins', alreadyClaimed: false, coins: 100, credits: 1 });
    const replay = await call(h, 'POST', '/v1/me/achievements/ops_coins/claim', { token: p.tok, idem: key });
    expect(replay.body.data).toEqual(first.body.data);
    const again = await call(h, 'POST', '/v1/me/achievements/ops_coins/claim', { token: p.tok, idem: idemKey() });
    expect(again.body.data.alreadyClaimed).toBe(true);
    expect(await ledger(p.userId, 'ACHIEVEMENT')).toEqual([{ currency: 'coins', amount: 100 }]);
  });

  it('names reward cosmetics and grants them with 汪鑽 to a linked account', async () => {
    const p = await player();
    await unlock(p.userId, 'ops_gems');
    const view = await call(h, 'GET', '/v1/me/achievements', { token: p.tok });
    expect(view.body.data.rewardItems.title_scholar).toEqual({ name: '小學究', type: 'title' });
    const all = await call(h, 'POST', '/v1/me/achievements/claim-all', { token: p.tok, idem: idemKey() });
    expect(all.body.data.waiting).toEqual([]);
    expect(all.body.data.claimed).toHaveLength(1);
    expect(all.body.data.claimed[0]).toMatchObject({ awardId: 'ops_gems', gems: 5 });
    const [owned] =
      await h.admin`SELECT 1 FROM economy.inventory WHERE user_id = ${p.userId} AND item_id = 'title_scholar'`;
    expect(owned).toBeTruthy();
  });

  it('keeps a 汪鑽 reward waiting for a guest instead of paying it', async () => {
    const g = await player(true);
    await unlock(g.userId, 'ops_gems');
    await unlock(g.userId, 'ops_coins');
    const one = await call(h, 'POST', '/v1/me/achievements/ops_gems/claim', { token: g.tok, idem: idemKey() });
    expect(one.body.error?.code).toBe('GUEST_NOT_ALLOWED');
    const all = await call(h, 'POST', '/v1/me/achievements/claim-all', { token: g.tok, idem: idemKey() });
    expect(all.body.data.waiting).toEqual(['ops_gems']);
    expect(all.body.data.claimed.map((c: { awardId: string }) => c.awardId)).toEqual(['ops_coins']);
    const gems = await h.admin`SELECT 1 FROM economy.ledger WHERE user_id = ${g.userId} AND currency = 'gems'`;
    expect(gems).toHaveLength(0);
  });
});

it('gives two free renames, one right after the other, and no more when paid renames are disabled', async () => {
  const p = await player();
  const path = '/v1/me/nickname';
  const first = await call(h, 'POST', path, { token: p.tok, idem: idemKey(), body: { nickname: '首次改名' } });
  expect(first.status).toBe(200);
  const left = await call(h, 'GET', path + '/quote', { token: p.tok });
  expect(left.body.data).toMatchObject({ enabled: false, free: true, freeLeft: 1, affordable: true });
  const second = await call(h, 'POST', path, { token: p.tok, idem: idemKey(), body: { nickname: '再次改名' } });
  expect(second.body.data, JSON.stringify(second.body.error)).toMatchObject({ kind: 'FREE', charged: 0 });
  await h.admin`UPDATE game.profiles SET nickname_changed_at=now() - interval '60 days' WHERE user_id=${p.userId}`;
  const q = await call(h, 'GET', path + '/quote', { token: p.tok });
  expect(q.body.data).toMatchObject({ enabled: false, free: false, freeLeft: 0, affordable: false });
  const third = await call(h, 'POST', path, { token: p.tok, idem: idemKey(), body: { nickname: '三次改名' } });
  expect(third.body.error?.code).toBe('FEATURE_UNAVAILABLE');
});

describe('missions', () => {
  it('deals a board, counts a server event once, and pays the mission and the chest once', async () => {
    const p = await player();
    const view = await call(h, 'GET', '/v1/me/missions', { token: p.tok });
    expect(view.body.data.enabled).toBe(true);
    const daily = view.body.data.daily;
    expect(daily.missions.map((x: { missionId: string }) => x.missionId)).toEqual(['ops_daily']);
    const early = await call(h, 'POST', '/v1/me/missions/ops_daily/claim', {
      token: p.tok,
      idem: idemKey(),
      body: { periodKey: daily.periodKey },
    });
    expect(early.body.error?.code).toBe('INVALID_STATE');

    expect(await gameFinished(p.userId, 'run-1')).toEqual([
      `${daily.periodKey}:ops_daily`,
      expect.stringMatching(/^W:/),
    ]);
    expect(await gameFinished(p.userId, 'run-1')).toEqual([]);

    const claim = await call(h, 'POST', '/v1/me/missions/ops_daily/claim', {
      token: p.tok,
      idem: idemKey(),
      body: { periodKey: daily.periodKey },
    });
    expect(claim.body.data).toMatchObject({ alreadyClaimed: false, coins: 30 });
    const chest = await call(h, 'POST', '/v1/me/missions/chest/claim', {
      token: p.tok,
      idem: idemKey(),
      body: { periodKey: daily.periodKey },
    });
    expect(chest.status).toBe(200);
    const earned =
      await h.admin`SELECT award_id FROM game.player_awards WHERE user_id=${p.userId} AND award_id='chests_1'`;
    expect(earned).toHaveLength(1);
    const twice = await call(h, 'POST', '/v1/me/missions/chest/claim', {
      token: p.tok,
      idem: idemKey(),
      body: { periodKey: daily.periodKey },
    });
    expect(twice.body.data.alreadyClaimed).toBe(true);
    expect(await ledger(p.userId, 'MISSION')).toEqual([{ currency: 'coins', amount: 30 }]);

    const weekly = (await call(h, 'GET', '/v1/me/missions', { token: p.tok })).body.data.weekly;
    const wChest = await call(h, 'POST', '/v1/me/missions/chest/claim', {
      token: p.tok,
      idem: idemKey(),
      body: { periodKey: weekly.periodKey },
    });
    expect(wChest.body.data.designatedItem).toBe('frame_chalk');
    const [frame] =
      await h.admin`SELECT 1 FROM economy.inventory WHERE user_id = ${p.userId} AND item_id = 'frame_chalk'`;
    expect(frame).toBeTruthy();
  });

  it('replaces a dealt mission that can no longer be finished, so the chest can open', async () => {
    const id = uid();
    const tok = await token(h, id);
    await call(h, 'GET', '/v1/me/missions', { token: tok });
    const stuck = { ...mission('old-ad', 'DAILY', { coins: 5 }), metric: 'rewardedAds' };
    await h.admin`UPDATE game.mission_boards SET missions = ${h.admin.json([stuck] as never)}
                  WHERE user_id = ${id} AND period_key LIKE 'D:%'`;
    const view = await call(h, 'GET', '/v1/me/missions', { token: tok });
    const daily = view.body.data.daily.missions as { missionId: string; metric: string; progress: number }[];
    expect(daily).toHaveLength(1);
    expect(daily[0]).toMatchObject({ metric: 'games', progress: 0 });
    // a second look changes nothing
    const again = await call(h, 'GET', '/v1/me/missions', { token: tok });
    expect(again.body.data.daily.missions).toEqual(daily);
  });

  it('opens the chest after enough missions, pays its luck, and pays the same when asked twice', async () => {
    const pays = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const p = await player();
      const daily = (await call(h, 'GET', '/v1/me/missions', { token: p.tok })).body.data.daily;
      // a board of three, as the real pool deals it, whose chest asks for two
      const three = ['a', 'b', 'c'].map((k) => mission(`three-${k}`, 'DAILY', { coins: 5 }));
      await h.admin`UPDATE game.mission_boards SET missions = ${h.admin.json(three as never)},
          chest = ${h.admin.json({
            reward: { coins: 100 },
            needs: 2,
            luck: [
              { times: 5, pct: 30 },
              { times: 2, pct: 40 },
            ],
          })}
        WHERE user_id = ${p.userId} AND period_key = ${daily.periodKey}`;
      await h.admin`INSERT INTO game.mission_progress (user_id, period_key, mission_id, progress, completed_at)
        VALUES (${p.userId}, ${daily.periodKey}, 'three-a', 1, now()), (${p.userId}, ${daily.periodKey}, 'three-b', 0, NULL),
               (${p.userId}, ${daily.periodKey}, 'three-c', 0, NULL)`;
      const claim = () =>
        call(h, 'POST', '/v1/me/missions/chest/claim', {
          token: p.tok,
          idem: idemKey(),
          body: { periodKey: daily.periodKey },
        });
      const chest = async () => (await call(h, 'GET', '/v1/me/missions', { token: p.tok })).body.data.daily.chest;
      expect(await chest()).toMatchObject({ needs: 2, claimable: false });
      expect((await claim()).body.error?.code).toBe('INVALID_STATE');
      await h.admin`UPDATE game.mission_progress SET progress = 1, completed_at = now()
        WHERE user_id = ${p.userId} AND mission_id = 'three-c'`;
      expect(await chest()).toMatchObject({ needs: 2, claimable: true });
      const first = (await claim()).body.data;
      expect(first.coins).toBe(100 * first.times);
      expect((await claim()).body.data).toMatchObject({ alreadyClaimed: true, times: first.times, coins: first.coins });
      expect(await ledger(p.userId, 'MISSION_CHEST')).toEqual([{ currency: 'coins', amount: first.coins }]);
      pays.add(first.times);
    }
    expect([...pays].every((t) => [1, 2, 5].includes(t))).toBe(true);
    expect(pays.size).toBeGreaterThan(1);
  });

  it('pays a guest 柯基幣 but never 汪鑽', async () => {
    const g = await player(true);
    const weekly = (await call(h, 'GET', '/v1/me/missions', { token: g.tok })).body.data.weekly;
    await gameFinished(g.userId, 'guest-run');
    const claim = await call(h, 'POST', '/v1/me/missions/ops_weekly/claim', {
      token: g.tok,
      idem: idemKey(),
      body: { periodKey: weekly.periodKey },
    });
    expect(claim.status).toBe(200);
    expect(claim.body.data.coins).toBe(60);
    expect(claim.body.data.gems).toBe(0);
    const gems = await h.admin`SELECT 1 FROM economy.ledger WHERE user_id = ${g.userId} AND currency = 'gems'`;
    expect(gems).toHaveLength(0);
  });

  it('refuses a period that has ended', async () => {
    const p = await player();
    const r = await call(h, 'POST', '/v1/me/missions/ops_daily/claim', {
      token: p.tok,
      idem: idemKey(),
      body: { periodKey: 'D:2026-01-01' },
    });
    expect(r.body.error?.code).toBe('EXPIRED');
  });
});

describe('lobby notices and unlock-only items', () => {
  it('sends the unread popup and the home banner in the lobby preview', async () => {
    const p = await player();
    const preview = await call(h, 'GET', '/v1/home?preview=1', { token: p.tok });
    const items = preview.body.data.announcements as {
      announcement_id: string;
      popup?: boolean;
      home_banner?: boolean;
    }[];
    expect(items.map((n) => n.announcement_id)).toEqual([POPUP, BANNER, PLAIN]);
    expect(items[0]).toMatchObject({ popup: true, read: false });
    expect(items[1]).toMatchObject({ home_banner: true, action_screen: 'MISSIONS' });
    const read = await call(h, 'PUT', `/v1/announcements/${RELEASE}/${POPUP}/read`, { token: p.tok, idem: idemKey() });
    expect(read.status).toBeLessThan(300);
    const after = await call(h, 'GET', '/v1/home?preview=1', { token: p.tok });
    expect(after.body.data.announcements[0].announcement_id).toBe(BANNER);
  });

  it('lists an unlock-only item with its channel and never sells it', async () => {
    const p = await player();
    const catalog = await call(h, 'GET', '/v1/shop/catalog', { token: p.tok });
    const item = (catalog.body.data.items as { itemId: string; unlockOnly?: boolean; acquisition?: string[] }[]).find(
      (x) => x.itemId === 'frame_legend',
    );
    expect(item).toMatchObject({ unlockOnly: true, acquisition: ['ACHIEVEMENT'] });
  });
});

it('freezes earned rewards across a reprice and retirement, counts typing across modes and deduplicates runs', async () => {
  const { recordStats, metricReader } = await import('../src/services/stats');
  const p = await player();
  const play = (mode: 'RANKED' | 'TOPIC', eventKey: string) =>
    h.api.begin((tx) =>
      recordStats(
        tx,
        { userId: p.userId, eventKey, mode, answerMode: 'TEXT_ENTRY', correct: 10, questions: 10 },
        h.clock.now(),
      ),
    );
  const ranked = await play('RANKED', 'match:' + uid());
  expect(ranked).toContain('ops_coins');
  expect(ranked).not.toContain('first_exam');
  const key = 'run:' + uid();
  expect(await play('TOPIC', key)).toEqual(expect.arrayContaining(['first_exam', 'perfect_1']));
  expect(await play('TOPIC', key)).toEqual([]);
  const read = await metricReader(h.api, p.userId);
  expect(read('typedCorrect', 'ALL')).toBe(20);
  expect(read('perfectSolo', 'ALL')).toBe(1);
  const { canonicalJson, sha256 } = await import('@ka/shared');
  const next = async (version: number) => {
    const b = await syntheticPublishBody(
      {
        releaseId: 'r-ops-2',
        seq: 2,
        config: { ...TEST_CONFIG_LAYER, flags: { missions: true, achievementRewards: true } },
      },
      { expectedActive: RELEASE },
    );
    const m = {
      ...b.manifest,
      achievements: [
        ...ACHIEVEMENTS.map((a) => ({ ...a, reward: null })),
        { ...achievement('ops_coins', { coins: 25 }, 10), version },
      ],
    };
    return publish(h.api, { ...b, manifest: m, manifestHash: await sha256(canonicalJson(m)) } as never, {
      poolGate: 'warn',
      reuseContentBanks: false,
      activate: { expectedActive: RELEASE },
      actor: 'test',
      now: h.clock.now(),
    });
  };
  await expect(next(1)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  await next(2);
  clearConfigCache();
  const view = await call(h, 'GET', '/v1/me/achievements', { token: p.tok });
  expect(view.body.data.claimableCount).toBe(2);
  for (const id of ['ops_coins', 'ops_gems']) {
    const claim = await call(h, 'POST', '/v1/me/achievements/' + id + '/claim', { token: p.tok, idem: idemKey() });
    expect(claim.body.data).toMatchObject(
      id === 'ops_coins' ? { coins: 100, credits: 1 } : { gems: 5, items: { granted: ['title_scholar'] } },
    );
  }
  const claims = await h.admin`SELECT release_id FROM game.achievement_claims WHERE user_id=${p.userId}`;
  expect(claims.map((r) => r.release_id)).toEqual([RELEASE, RELEASE]);
});
