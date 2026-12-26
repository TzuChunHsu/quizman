/**
 * Player statistics, achievements and milestones (handoff D, NEW-PROF-01/03/04/05).
 * Server-side projection in the settlement transaction, idempotent per settlement, no rewards before approval,
 * hidden achievements masked, backfill SQL agrees with the live projection.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { planMatch } from '../src/services/plans';
import { loadActiveConfig } from '../src/services/config-provider';
import { recordStats } from '../src/services/stats';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';

let h: Harness;
let topicId: string;
beforeAll(async () => {
  h = await setup('stats');
  const r = await publishSynthetic(h, {
    releaseId: 'r-stats-1',
    seq: 1,
    config: { ...TEST_CONFIG_LAYER, flags: { achievementRewards: true } },
  });
  topicId = r.manifest.topics[0]!.topicId;
});
afterAll(async () => h?.close());

async function topicRun(tok: string, answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY', rightCount: number, ten = false) {
  const q = await call(h, 'POST', '/v1/solo/entry-quotes', {
    token: tok,
    body: ten ? { mode: 'CLASSIC', answerMode } : { mode: 'TOPIC', answerMode, topicId, difficulty: 'EASY' },
  });
  const r = await call(h, 'POST', '/v1/solo/runs', {
    token: tok,
    body: { quoteId: q.body.data.quoteId, ...(ten ? { format: 'TEN' } : {}) },
    idem: idemKey('c'),
  });
  expect(r.status, JSON.stringify(r.body.error)).toBe(201);
  let run = r.body.data.run;
  let settlement: Record<string, unknown> | null = null;
  for (let i = 0; i < 10; i++) {
    const n = await call(h, 'POST', `/v1/solo/runs/${run.runId}/next`, {
      token: tok,
      body: { expectedRevision: run.revision },
    });
    const qu = n.body.data.question;
    const right = i < rightCount;
    const code = /測試題 (\d+)/.exec(qu.promptText ?? '')![1]!;
    const sub =
      answerMode === 'MULTIPLE_CHOICE'
        ? { answerMode, optionId: right ? 'a' : 'b' }
        : { answerMode, action: 'SUBMIT', answerText: right ? `代號${code}` : '錯誤答案' };
    const a = await call(h, 'POST', `/v1/solo/runs/${run.runId}/answers`, {
      token: tok,
      body: {
        questionId: qu.questionId,
        variantId: qu.variantId,
        requestId: idemKey('a'),
        expectedRevision: n.body.data.run.revision,
        ...sub,
      },
    });
    expect(a.status, JSON.stringify(a.body.error)).toBe(200);
    run = a.body.data.run;
    settlement = a.body.data.settlement ?? settlement;
  }
  expect(run.state).toBe('FINISHED');
  return { run, settlement };
}

describe('player stats and awards', () => {
  it('mixed friend rooms can fill a short tier without reducing size or loosening fixed difficulty', async () => {
    const { config, releaseId } = await loadActiveConfig(h.api, h.clock.now());
    const p = {
      kind: 'ROOM',
      releaseId,
      topicIds: [topicId],
      answerMode: 'MULTIPLE_CHOICE',
      difficulty: 'MIXED',
      questionCount: 70,
      userIds: [uid(), uid()],
      at: h.clock.now(),
    } as const;
    const plan = (difficulty: 'MIXED' | 'NORMAL', questionCount: number) =>
      planMatch(h.api, config, h.rng, {
        ...p,
        topicIds: [topicId],
        userIds: [...p.userIds],
        difficulty,
        questionCount,
      });
    const mixed = await plan('MIXED', 70);
    expect(new Set(mixed.map((q) => q.candidate.factFamilyId)).size).toBe(70);
    await expect(plan('NORMAL', 31)).rejects.toMatchObject({ code: 'POOL_UNAVAILABLE' });
    await expect(plan('MIXED', 91)).rejects.toMatchObject({ code: 'POOL_UNAVAILABLE' });
  });

  it('ten questions finish despite mistakes and only the qualifying stage grants XP', async () => {
    const user = uid(),
      tok = await token(h, user);
    const { run, settlement } = await topicRun(tok, 'MULTIPLE_CHOICE', 3, true);
    expect(run.classic.format).toBe('TEN');
    expect(run.correct).toBe(3);
    expect(settlement!.xp).toBe(10);
    const best = await h.admin`SELECT run_id FROM game.personal_bests WHERE user_id=${user}`;
    expect(best).toHaveLength(0);
    const [record] = await h.admin`
      SELECT games, best_score, best_levels FROM game.player_stats WHERE user_id=${user} AND scope='CLASSIC'`;
    expect(record).toMatchObject({ games: 1, best_score: null, best_levels: null });
  });
  it('unsettled match returns no inferred earnings', async () => {
    const u = uid(),
      tok = await token(h, u),
      match = uid();
    const path = `/v1/me/matches/${match}/rewards`;
    const r = await call(h, 'GET', path, { token: tok });
    expect(r.body.data).toEqual({ receipt: null });
    await h.admin`INSERT INTO game.matches(match_id,kind,answer_mode,ruleset_hash,status,question_count,ended_at,summary_hash) VALUES (${match},'ROOM','MULTIPLE_CHOICE','test','COMPLETED',10,now(),'test')`;
    await h.admin`INSERT INTO game.match_players(match_id,user_id,total,correct,rank,abandoned,valid_for_reward,coins_awarded,xp_awarded) VALUES (${match},${u},10,1,1,false,true,20,5)`;
    expect((await call(h, 'GET', path, { token: tok })).body.data).toEqual({ receipt: { coins: 20, xp: 5 } });
    expect((await call(h, 'GET', path, { token: await token(h, uid()) })).body.data).toEqual({ receipt: null });
    await h.admin`DELETE FROM game.match_players WHERE match_id=${match}`;
    await h.admin`DELETE FROM game.matches WHERE match_id=${match}`;
  });

  it('a finished run updates ALL, mode and mode:answer rows and unlocks achievements once', async () => {
    const user = uid();
    const tok = await token(h, user);
    const empty = await call(h, 'GET', '/v1/me/stats', { token: tok });
    const noItems = {
      owned: 0,
      total: 2,
      byType: [
        { type: 'frame', owned: 0, total: 1 },
        { type: 'title', owned: 0, total: 1 },
      ],
    };
    expect(empty.body.data).toEqual({ scopes: [], threeStarTiers: 0, collection: noItems });

    const { run, settlement } = await topicRun(tok, 'MULTIPLE_CHOICE', 10);
    expect(settlement!.awardsUnlocked).toEqual(
      expect.arrayContaining(['first_exam', 'first_ten_right', 'three_star_1']),
    );

    const stats = (await call(h, 'GET', '/v1/me/stats', { token: tok })).body.data;
    const all = stats.scopes.find((s: { scope: string }) => s.scope === 'ALL');
    expect(all).toMatchObject({
      games: 1,
      questions: 10,
      correct: 10,
      accuracyPct: 100,
      bestScore: null,
      bestStreak: 10,
    });
    expect(stats.scopes.map((s: { scope: string }) => s.scope).sort()).toEqual([
      'ALL',
      'TOPIC',
      'TOPIC:MULTIPLE_CHOICE',
    ]);
    expect(stats.threeStarTiers).toBe(1);

    // a replayed settlement never counts twice
    await h.api.begin(async (tx) =>
      expect(
        await recordStats(
          tx,
          {
            userId: user,
            eventKey: `run:${run.runId}`,
            mode: 'TOPIC',
            answerMode: 'MULTIPLE_CHOICE',
            questions: 10,
            correct: 10,
          },
          h.clock.now(),
        ),
      ).toEqual([]),
    );
    const again = (await call(h, 'GET', '/v1/me/stats', { token: tok })).body.data;
    expect(again).toEqual(stats);

    // Unlocking never credits the wallet until the player claims the reward.
    const ledger = await h.admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM economy.ledger WHERE user_id = ${user} AND source_type ILIKE '%ACHIEVEMENT%'`;
    expect(ledger[0]!.n).toBe(0);
  });

  it('pays the first solo unlock exactly once through the normal topic settlement path', async () => {
    const user = uid();
    const tok = await token(h, user);
    const { run, settlement } = await topicRun(tok, 'MULTIPLE_CHOICE', 8);
    expect(run.score).toBe(1200);
    expect(settlement).toMatchObject({ chestTier: 2 });
    const read = async () => (await call(h, 'GET', '/v1/me/achievements', { token: tok })).body.data.achievements;
    expect(await read()).toContainEqual(expect.objectContaining({ id: 'first_exam', claimable: true }));
    const r = await call(h, 'POST', '/v1/me/achievements/first_exam/claim', { token: tok, idem: idemKey('claim') });
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(r.body.data).toMatchObject({ alreadyClaimed: false, coins: 50 });
    expect(await read()).toContainEqual(expect.objectContaining({ id: 'first_exam', claimable: false }));
    const again = await call(h, 'POST', '/v1/me/achievements/first_exam/claim', { token: tok, idem: idemKey('again') });
    expect(again.body.data).toMatchObject({ alreadyClaimed: true });
  });
  it('shows progress, masks hidden achievements and reports the next milestone tier', async () => {
    const user = uid();
    const tok = await token(h, user);
    await topicRun(tok, 'TEXT_ENTRY', 4);
    const v = (await call(h, 'GET', '/v1/me/achievements', { token: tok })).body.data;
    const profile = (await call(h, 'GET', '/v1/me/achievements?view=profile', { token: tok })).body.data;
    const unlocked = (
      await call(h, 'GET', '/v1/me/achievements?view=unlocked&ids=first_exam,classic_level_20', { token: tok })
    ).body.data;
    expect(profile).toMatchObject({
      total: v.total,
      unlockedCount: v.unlockedCount,
      milestones: v.milestones,
      showcase: v.showcase,
    });
    expect(profile.achievements).toHaveLength(4);
    expect(profile.achievements[0]).not.toHaveProperty('reward');
    expect(unlocked.achievements).toEqual([expect.objectContaining({ id: 'first_exam', state: 'UNLOCKED' })]);
    expect(unlocked.achievements[0]).not.toHaveProperty('claimable');
    const byId = new Map(v.achievements.map((a: { id: string }) => [a.id, a]));
    expect(byId.get('first_exam')).toMatchObject({ state: 'UNLOCKED' });
    expect(byId.get('first_ten_right')).toMatchObject({ state: 'IN_PROGRESS', progress: { value: 4, target: 10 } });
    expect(byId.get('ranked_first_win')).toMatchObject({ state: 'LOCKED', progress: { value: 0, target: 1 } });
    expect(byId.get('classic_level_20')).toMatchObject({ title: '???', progress: null, hidden: true });
    const answered = v.milestones.find((m: { id: string }) => m.id === 'answered');
    expect(answered).toMatchObject({ value: 10, tiersReached: 0, next: { tier: 1, target: 100, remaining: 90 } });
    const stats = (await call(h, 'GET', '/v1/me/stats', { token: tok })).body.data;
    expect(stats.scopes.find((s: { scope: string }) => s.scope === 'TOPIC:TEXT_ENTRY')).toMatchObject({
      questions: 10,
      correct: 4,
      accuracyPct: 40,
      bestStreak: 4,
    });
  });

  it('ranked games keep W/L/D and win rate; milestone tiers are reached once', async () => {
    const user = uid();
    const tok = await token(h, user);
    await call(h, 'GET', '/v1/me', { token: tok });
    const outcomes = ['WIN', 'LOSS', 'DRAW', 'WIN'] as const;
    for (let i = 0; i < 12; i++) {
      await h.api.begin((tx) =>
        recordStats(
          tx,
          {
            userId: user,
            eventKey: `match:m-${i}:${user}`,
            mode: 'RANKED',
            answerMode: 'MULTIPLE_CHOICE',
            questions: 10,
            correct: 6,
            outcome: outcomes[i % 4],
          },
          h.clock.now(),
        ),
      );
    }
    const stats = (await call(h, 'GET', '/v1/me/stats', { token: tok })).body.data;
    expect(stats.scopes.find((s: { scope: string }) => s.scope === 'RANKED')).toMatchObject({
      games: 12,
      wins: 6,
      losses: 3,
      draws: 3,
      winRatePct: 50,
    });
    const awards = await h.admin<{ award_id: string }[]>`
      SELECT award_id FROM game.player_awards WHERE user_id = ${user} ORDER BY award_id`;
    expect(awards.map((a) => a.award_id)).toEqual(
      expect.arrayContaining(['ms:answered:1', 'ms:exams:1', 'ms:ranked:1', 'ms:right:1', 'ranked_first_win']),
    );
    expect(awards.filter((a) => a.award_id === 'ms:answered:1')).toHaveLength(1);
  });

  it('history pages newest first with a cursor and rejects a forged cursor', async () => {
    const tok = await token(h, uid());
    for (let i = 0; i < 3; i++) {
      await topicRun(tok, 'MULTIPLE_CHOICE', 5);
      h.clock.advance(1000);
    }
    const p1 = (await call(h, 'GET', '/v1/me/history?type=SOLO&limit=2', { token: tok })).body.data;
    expect(p1.runs).toHaveLength(2);
    expect(p1.matches).toEqual([]);
    expect(p1.nextRunsCursor).toEqual(expect.any(String));
    const p2 = (
      await call(h, 'GET', `/v1/me/history?type=SOLO&limit=2&runsBefore=${p1.nextRunsCursor}`, { token: tok })
    ).body.data;
    expect(p2.runs).toHaveLength(1);
    expect(p2.nextRunsCursor).toBeNull();
    const ids = [...p1.runs, ...p2.runs].map((r: { run_id: string }) => r.run_id);
    expect(new Set(ids).size).toBe(3);
    const bad = await call(h, 'GET', '/v1/me/history?runsBefore=bm90LWEtY3Vyc29y', { token: tok });
    expect(bad.body.error?.code).toBe('VALIDATION_FAILED');
    const ranked = (await call(h, 'GET', '/v1/me/ranked', { token: tok })).body.data;
    expect(ranked).toEqual({ seasons: [] });
  });

  it('the migration backfill reproduces the live projection', async () => {
    // the ten-question game was added after the backfill and keeps its scores out of the survival records
    const tenPlayers = h.admin`SELECT user_id FROM game.solo_runs WHERE engine_state ->> 'format' = 'TEN'`;
    const live =
      await h.admin`SELECT user_id, scope, games, questions, correct, wins, losses, draws, best_score, best_levels, best_streak
                               FROM game.player_stats WHERE user_id IN (SELECT user_id FROM game.solo_runs EXCEPT ${tenPlayers}) ORDER BY user_id, scope`;
    const sqlText = readFileSync(join(__dirname, '../../../supabase/migrations/0013_player_stats_awards.sql'), 'utf8');
    const backfill = sqlText.slice(sqlText.indexOf('WITH runs AS'));
    await h.admin
      .begin(async (tx) => {
        await tx`DELETE FROM game.player_stats WHERE user_id IN (SELECT user_id FROM game.solo_runs)`;
        await tx`DELETE FROM game.stat_events`;
        await tx.unsafe(backfill.replace(/INSERT INTO game\.stat_events[\s\S]*$/, ''));
        const streakSql = readFileSync(join(__dirname, '../../../supabase/migrations/0015_best_streak.sql'), 'utf8');
        await tx.unsafe(streakSql.slice(streakSql.indexOf('WITH marked AS')));
        const rebuilt =
          await tx`SELECT user_id, scope, games, questions, correct, wins, losses, draws, best_score, best_levels, best_streak
                               FROM game.player_stats WHERE user_id IN (SELECT user_id FROM game.solo_runs EXCEPT ${tenPlayers}) ORDER BY user_id, scope`;
        expect(rebuilt).toEqual(live);
        throw new Error('rollback');
      })
      .catch((e) => expect((e as Error).message).toBe('rollback'));
  });
});

describe('collection progress (NEW-PROF-01)', () => {
  it('counts owned cosmetics of the active release, leaving out default items and retired ones', async () => {
    const user = uid();
    const tok = await token(h, user);
    await call(h, 'GET', '/v1/me', { token: tok });
    // equipping the default avatar puts it in the inventory, but it is everyone's and does not count
    expect(
      (await call(h, 'POST', '/v1/me/equipment', { token: tok, body: { slot: 'avatar', itemId: 'avatar_default' } }))
        .status,
    ).toBe(200);
    await h.admin`INSERT INTO economy.inventory (user_id, item_id, source) VALUES
      (${user}, 'frame_chalk', 'PURCHASE'), (${user}, 'frame_from_an_old_release', 'PURCHASE')`;
    const { collection } = (await call(h, 'GET', '/v1/me/stats', { token: tok })).body.data;
    expect(collection).toEqual({
      owned: 1,
      total: 2,
      byType: [
        { type: 'frame', owned: 1, total: 1 },
        { type: 'title', owned: 0, total: 1 },
      ],
    });
  });
});

describe('achievement showcase (NEW-PROF-06)', () => {
  it('shows up to three of my unlocked achievements in my order and refuses anything else', async () => {
    const user = uid();
    const other = uid();
    const tok = await token(h, user);
    const otherTok = await token(h, other);
    await call(h, 'GET', '/v1/me', { token: tok });
    await call(h, 'GET', '/v1/me', { token: otherTok });
    const unlock = (u: string, id: string, kind = 'ACHIEVEMENT') =>
      h.admin`INSERT INTO game.player_awards (user_id, award_id, kind, definition_version, unlocked_at)
              VALUES (${u}, ${id}, ${kind}, 1, now())`;
    for (const id of ['first_exam', 'first_ten_right', 'right_100', 'classic_level_5']) await unlock(user, id);
    await unlock(user, 'ms:games:0', 'MILESTONE');
    await unlock(other, 'room_first');
    const put = (t: string, awardIds: unknown) => call(h, 'PUT', '/v1/me/showcase', { token: t, body: { awardIds } });

    expect((await call(h, 'GET', '/v1/me/achievements', { token: tok })).body.data).toMatchObject({
      showcase: [],
      showcaseSlots: 3,
    });
    const ok = await put(tok, ['right_100', 'first_exam', 'classic_level_5']);
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
    expect(ok.body.data.showcase).toEqual(['right_100', 'first_exam', 'classic_level_5']);
    expect((await call(h, 'GET', '/v1/me/achievements', { token: tok })).body.data.showcase).toEqual([
      'right_100',
      'first_exam',
      'classic_level_5',
    ]);

    // refused: a fourth slot, repeats, locked, someone else's, a milestone, an unknown id
    expect(
      (await put(tok, ['first_exam', 'first_ten_right', 'right_100', 'classic_level_5'])).body.error,
    ).toMatchObject({ code: 'VALIDATION_FAILED', details: { max: 3 } });
    expect((await put(tok, ['first_exam', 'first_exam'])).body.error?.code).toBe('VALIDATION_FAILED');
    for (const bad of ['right_1000', 'room_first', 'ms:games:0', 'no_such_award'])
      expect((await put(tok, ['first_exam', bad])).body.error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { invalid: [bad] },
      });
    expect((await put(tok, { first: 'first_exam' })).status).toBe(400);
    // nothing changed after the refusals, and the other player's showcase is untouched
    expect((await call(h, 'GET', '/v1/me/achievements', { token: tok })).body.data.showcase).toEqual([
      'right_100',
      'first_exam',
      'classic_level_5',
    ]);
    expect((await call(h, 'GET', '/v1/me/achievements', { token: otherTok })).body.data.showcase).toEqual([]);

    // an award that is no longer unlocked drops out on read; clearing works
    await h.admin`DELETE FROM game.player_awards WHERE user_id = ${user} AND award_id = 'first_exam'`;
    expect((await call(h, 'GET', '/v1/me/achievements', { token: tok })).body.data.showcase).toEqual([
      'right_100',
      'classic_level_5',
    ]);
    expect((await put(tok, [])).body.data.showcase).toEqual([]);
    // the database refuses more than three even if the API check were bypassed
    await expect(
      h.admin`UPDATE game.profiles SET showcase = ARRAY['a','b','c','d'] WHERE user_id = ${user}`,
    ).rejects.toThrow(/check/i);
  });
});

it('unlocks nine-star mastery once, only for three difficulties of one topic and answer mode', async () => {
  const userId = uid();
  const tok = await token(h, userId);
  await call(h, 'GET', '/v1/me', { token: tok });
  const secondTopic = uid();
  const awardId = 'topic_mastery_1';
  const put = (topic: string, mode: string, difficulty: string, ruleset = 'test') =>
    h.admin`
      INSERT INTO game.topic_progress
        (user_id, topic_id, answer_mode, difficulty, ruleset, question_count, best_stars)
      VALUES (${userId}, ${topic}, ${mode}, ${difficulty}, ${ruleset}, 10, 3)`;
  const record = (eventKey: string) =>
    h.api.begin((tx) =>
      recordStats(
        tx,
        { userId, eventKey, mode: 'TOPIC', answerMode: 'MULTIPLE_CHOICE', questions: 10, correct: 10 },
        h.clock.now(),
      ),
    );
  await put(topicId, 'MULTIPLE_CHOICE', 'EASY');
  await put(topicId, 'MULTIPLE_CHOICE', 'EASY', 'retired');
  await put(topicId, 'MULTIPLE_CHOICE', 'NORMAL');
  await put(secondTopic, 'MULTIPLE_CHOICE', 'HARD');
  await put(topicId, 'TEXT_ENTRY', 'HARD');
  expect(await record(`run:${uid()}`)).not.toContain(awardId);
  await put(topicId, 'MULTIPLE_CHOICE', 'HARD');
  const eventKey = `run:${uid()}`;
  expect(await record(eventKey)).toContain(awardId);
  expect(await record(eventKey)).toEqual([]);
  expect(await record(`run:${uid()}`)).not.toContain(awardId);
  const { achievements } = (await call(h, 'GET', '/v1/me/achievements', { token: tok })).body.data;
  expect(achievements.find((a: { id: string }) => a.id === awardId)).toMatchObject({ state: 'UNLOCKED' });
});
