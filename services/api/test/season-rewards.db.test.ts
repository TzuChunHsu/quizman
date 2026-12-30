/**
 * Ranked points and season rewards: what a match adds or takes away and why, and one reward per player for the best
 * tier of a finished season.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { canonicalJson, DEFAULT_CONFIG, sha256 } from '@ka/shared';
import { rolloverSeason } from '../src/jobs/tasks';
import { SECRETS, call, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('seasonrewards');
  await publishSynthetic(h, { releaseId: 'r-season-1', seq: 1 });
  await rolloverSeason(h.api, h.clock.now());
});
afterAll(async () => h?.close());

const activeSeason = async () =>
  (
    await h.admin<{ season_id: string; ends_at: Date }[]>`
      SELECT season_id, ends_at FROM game.seasons WHERE status = 'ACTIVE'`
  )[0]!;
const rate = async (user: string, mode: string, rating: number, peak: number, games: number) =>
  h.admin`
    INSERT INTO game.ratings (season_id, answer_mode, user_id, rating, peak_rating, games, wins)
    VALUES (${(await activeSeason()).season_id}, ${mode}, ${user}, ${rating}, ${peak}, ${games}, ${Math.floor(games / 2)})`;
const player = async () => {
  const user = uid();
  const tok = await token(h, user);
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
  return { user, tok };
};

it('moves points by result, win streak, speed and accuracy, and tells the player why', async () => {
  const [a, b] = [await player(), await player()];
  const { season_id: seasonId } = await activeSeason();
  const [winner, loser] = [a.user, b.user];
  await rate(winner, 'MULTIPLE_CHOICE', 1190, 1190, 12);
  await rate(loser, 'MULTIPLE_CHOICE', 1210, 1210, 12);
  await h.admin`UPDATE game.ratings SET current_win_streak = 2 WHERE user_id = ${winner}`;
  const stats = { answered: 10, validSubmissions: 10, abandoned: false };
  const req = {
    matchId: randomUUID(),
    kind: 'RANKED',
    answerMode: 'MULTIPLE_CHOICE',
    seasonId,
    rulesetHash: 'a'.repeat(64),
    status: 'COMPLETED',
    questionCount: 10,
    endedAt: new Date(h.clock.now()).toISOString(),
    exposedQuestions: { [winner]: 10, [loser]: 10 },
    players: [
      { userId: winner, total: 9000, correct: 9, ...stats, accuracyPct: 90, fastPct: 80 },
      { userId: loser, total: 3000, correct: 3, ...stats, accuracyPct: 30, fastPct: 0 },
    ],
  };
  await h.admin`INSERT INTO game.match_plans (match_id, kind, answer_mode, release_id, plan)
    VALUES (${req.matchId}, 'RANKED', 'MULTIPLE_CHOICE', 'r-season-1', '{}'::jsonb)`;
  const summaryHash = await sha256(canonicalJson(req));
  const settled = await signedCall(h, 'POST', '/internal/settlements', { ...req, summaryHash }, SECRETS.serviceSigning);
  expect(settled.status, JSON.stringify(settled.body.error)).toBe(200);
  const receipt = async (tok: string) =>
    (await call(h, 'GET', `/v1/me/matches/${req.matchId}/rewards`, { token: tok })).body.data.receipt.rating;
  const won = await receipt(a.tok);
  const codes = won.parts.map((p: { code: string }) => p.code);
  expect(codes).toEqual(expect.arrayContaining(['BASE', 'STREAK', 'ACCURATE']));
  expect(won.before).toMatchObject({ rating: 1190 });
  expect(won.streak).toBe(3);
  const sum = (r: { parts: { points: number }[] }) => r.parts.reduce((n, p) => n + p.points, 0);
  expect(won.after.rating - won.before.rating).toBe(sum(won));
  const lost = await receipt(b.tok);
  expect(lost.after.rating).toBeLessThan(lost.before.rating);
  expect(lost.after.rating - lost.before.rating).toBe(sum(lost));
  expect(lost.parts.map((p: { code: string }) => p.code)).toContain('POOR');
});

it('pays the best tier of a finished season once, and only to players with enough games', async () => {
  const [gold, fresh] = [await player(), await player()];
  const s = DEFAULT_CONFIG.rewards.season;
  const { season_id: seasonId, ends_at: endsAt } = await activeSeason();
  // fell back to SILVER after peaking in GOLD; the other mode is lower
  const goldFloor = DEFAULT_CONFIG.tiers.thresholds[1]!;
  await rate(gold.user, 'MULTIPLE_CHOICE', goldFloor - 50, goldFloor + 10, s.minGames);
  await rate(gold.user, 'TEXT_ENTRY', 700, 700, 40);
  await rate(fresh.user, 'MULTIPLE_CHOICE', 2500, 2500, s.minGames - 1);

  const during = (await call(h, 'GET', '/v1/me/season-rewards', { token: gold.tok })).body.data;
  expect(during).toMatchObject({ ready: [], current: { tier: 'GOLD', qualified: true }, minGames: s.minGames });
  expect(during.tiers.map((t: { coins: number }) => t.coins)).toEqual(
    [...during.tiers.map((t: { coins: number }) => t.coins)].sort((x, y) => x - y),
  );

  h.clock.t = endsAt.getTime() + 60_000;
  expect((await rolloverSeason(h.api, h.clock.now())).action).toBe('rolled');
  // two months later the old session has run out
  gold.tok = await token(h, gold.user);
  fresh.tok = await token(h, fresh.user);
  const view = (await call(h, 'GET', '/v1/me/season-rewards', { token: gold.tok })).body.data;
  expect(view.ready).toHaveLength(1);
  expect(view.ready[0]).toMatchObject({ seasonId, tier: 'GOLD', coins: s.GOLD.coins, gems: s.GOLD.gems });
  expect((await call(h, 'GET', '/v1/me/season-rewards', { token: fresh.tok })).body.data.ready).toEqual([]);

  const wallet = async () => (await call(h, 'GET', '/v1/me', { token: gold.tok })).body.data.wallet;
  const claim = () =>
    call(h, 'POST', `/v1/me/season-rewards/${seasonId}/claim`, { token: gold.tok, idem: randomUUID() });
  const before = await wallet();
  expect((await claim()).body.data).toMatchObject({ alreadyClaimed: false, tier: 'GOLD', coins: s.GOLD.coins });
  expect((await claim()).body.data).toMatchObject({ alreadyClaimed: true, coins: 0, gems: 0 });
  const after = await wallet();
  expect(after.coins - before.coins).toBe(s.GOLD.coins);
  expect(after.gems - before.gems).toBe(s.GOLD.gems);
  expect(
    (await call(h, 'POST', `/v1/me/season-rewards/${seasonId}/claim`, { token: fresh.tok, idem: randomUUID() })).status,
  ).toBe(404);
});

it('rolls back a transient failure after rewards and retries the whole rollover only once', async () => {
  const { user } = await player();
  await rate(user, 'TEXT_ENTRY', 1400, 1500, 100);
  const old = await activeSeason();
  const now = old.ends_at.getTime() + 100;
  // Sequences survive rollback, so only the first attempted insert fails.
  await h.admin`CREATE SEQUENCE game.roll_attempt`;
  await h.admin`CREATE FUNCTION game.fail_roll_once() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
    BEGIN
      IF nextval('game.roll_attempt') = 1 THEN
        RAISE EXCEPTION 'canceling statement due to statement timeout' USING ERRCODE='57014';
      END IF;
      RETURN NEW;
    END $$`;
  await h.admin`CREATE TRIGGER fail_roll BEFORE INSERT ON game.seasons FOR EACH ROW EXECUTE FUNCTION game.fail_roll_once()`;
  try {
    await expect(rolloverSeason(h.api, now, () => false)).rejects.toMatchObject({ code: '57014' });
    expect((await activeSeason()).season_id).toBe(old.season_id);
    expect(await h.admin`SELECT 1 FROM game.season_rewards WHERE user_id=${user}`).toHaveLength(0);
    await h.admin`ALTER SEQUENCE game.roll_attempt RESTART WITH 1`;
    expect((await rolloverSeason(h.api, now)).action).toBe('rolled');
    expect((await rolloverSeason(h.api, now)).action).toBe('none');
    expect(await h.admin`SELECT 1 FROM game.season_rewards WHERE user_id=${user}`).toHaveLength(1);
    expect(await h.admin`SELECT 1 FROM game.seasons WHERE status='ACTIVE'`).toHaveLength(1);
  } finally {
    await h.admin`DROP TRIGGER fail_roll ON game.seasons`;
    await h.admin`DROP FUNCTION game.fail_roll_once()`;
    await h.admin`DROP SEQUENCE game.roll_attempt`;
  }
});

it('reserves Legend for qualified players, drains pending matches and carries inactive ratings', async () => {
  h.clock.t = (await activeSeason()).ends_at.getTime() - 3600000;
  const eligible = await player(),
    short = await player(),
    banned = await player();
  const old = await activeSeason();
  for (const [p, rating, games] of [
    [short, 2400, 29],
    [banned, 2350, 40],
    [eligible, 2300, 30],
  ] as const)
    await rate(p.user, 'MULTIPLE_CHOICE', rating, rating, games);
  await h.admin`UPDATE game.profiles SET banned_until='infinity' WHERE user_id=${banned.user}`;
  const me = async () => (await call(h, 'GET', '/v1/me', { token: eligible.tok })).body.data;
  expect((await me()).ratings[0].tier).toBe('LEGEND');
  const board = (await call(h, 'GET', '/v1/leaderboards/ranked?answerMode=MULTIPLE_CHOICE')).body.data;
  expect(board.entries.slice(0, 2).map((r: { tier: string }) => r.tier)).toEqual(['GRANDMASTER', 'LEGEND']);
  const end = old.ends_at.getTime();
  const id = randomUUID();
  await h.admin`INSERT INTO game.activity_reservations(user_id,lock_id,kind,ref_id,answer_mode,match_id,state,session_id,expires_at,season_id)
 VALUES(${eligible.user},${randomUUID()},'MATCH','ranked:MULTIPLE_CHOICE','MULTIPLE_CHOICE',${id},'IN_MATCH','season-test',${new Date(end + 1200000)},${old.season_id})`;
  expect((await rolloverSeason(h.api, end + 1000)).action).toBe('none');
  h.clock.t = end + 600000;
  expect((await rolloverSeason(h.api, h.clock.now())).action).toBe('rolled');
  const next = await activeSeason();
  expect(next.ends_at.toISOString().slice(11)).toBe('16:00:00.000Z');
  eligible.tok = await token(h, eligible.user);
  expect(await me()).toMatchObject({ legendSeason: expect.any(String), ratings: [{ rating: 1799, games: 0 }] });
  expect(await h.admin`SELECT 1 FROM game.season_rewards WHERE user_id=${banned.user}`).toHaveLength(0);
  const req = {
    matchId: id,
    kind: 'RANKED',
    answerMode: 'MULTIPLE_CHOICE',
    seasonId: old.season_id,
    rulesetHash: 'b'.repeat(64),
    status: 'COMPLETED',
    questionCount: 10,
    endedAt: new Date(end).toISOString(),
    players: [eligible, short].map((p, i) => ({
      userId: p.user,
      total: 8000 - i * 1000,
      correct: 8 - i,
      answered: 10,
      validSubmissions: 10,
      abandoned: false,
    })),
  };
  await h.admin`INSERT INTO game.match_plans(match_id,kind,answer_mode,release_id,plan) VALUES(${id},'RANKED','MULTIPLE_CHOICE','r-season-1','{}'::jsonb)`;
  const result = await signedCall(
    h,
    'POST',
    '/internal/settlements',
    { ...req, summaryHash: await sha256(canonicalJson(req)) },
    SECRETS.serviceSigning,
  );
  expect(result.status, JSON.stringify(result.body.error)).toBe(200);
  expect((await h.admin`SELECT status FROM game.matches WHERE match_id=${id}`)[0]?.status).toBe('NO_CONTEST');
  expect(
    (await h.admin`SELECT rating FROM game.ratings WHERE season_id=${old.season_id} AND user_id=${eligible.user}`)[0]
      ?.rating,
  ).toBe(2300);
  await rolloverSeason(h.api, next.ends_at.getTime());
  expect(
    (
      await h.admin`SELECT rating FROM game.ratings WHERE season_id=${(await activeSeason()).season_id} AND user_id=${eligible.user}`
    )[0]?.rating,
  ).toBe(1519);
});
