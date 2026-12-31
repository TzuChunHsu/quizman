import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { DEFAULT_CONFIG, canonicalJson, sha256, verifyToken, type WsTicketClaims } from '@ka/shared';
import { ratingChange, seededRng } from '@ka/game-engine';
import { rivalLooks } from '../src/services/rival-looks';
import { rolloverSeason } from '../src/jobs/tasks';
import { TEST_CONFIG_LAYER } from '../src/dev/synthetic';
import { SECRETS, call, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const releaseId = 'rival-test';
beforeAll(async () => {
  h = await setup('rival');
  await publishSynthetic(h, {
    releaseId,
    seq: 1,
    config: { ...TEST_CONFIG_LAYER, matchmaking: { rivals: { enabled: true, dailyRated: 2, seasonGain: 12 } } },
  });
  await rolloverSeason(h.api, h.clock.now());
});
afterAll(async () => h?.close());
const post = (path: string, body: unknown) => signedCall(h, 'POST', '/internal/' + path, body, SECRETS.serviceSigning);
async function play(
  userId: string,
  loss = false,
  activeRelease = releaseId,
  duel = false,
  score = 9000,
  consent = true,
) {
  const answerMode = duel ? 'TEXT_ENTRY' : 'MULTIPLE_CHOICE';
  const t = await call(h, 'POST', '/v1/matchmaking/tickets', { token: await token(h, userId), body: { answerMode } });
  expect(t.status, JSON.stringify(t.body.error)).toBe(201);
  const { ws, rating, seasonId } = t.body.data;
  const claims = await verifyToken<WsTicketClaims>(SECRETS.ticket, ws.ticket, h.clock.now());
  const matchId = uid(),
    rival = { userId: uid(), rating };
  const handoff = await post('activity-locks/match', {
    matchId,
    answerMode,
    seasonId,
    releaseId: activeRelease,
    rival: true,
    players: [{ userId, lockId: claims!.lid, sessionId: claims!.sid }],
  });
  expect(handoff.status, JSON.stringify(handoff.body.error)).toBe(200);
  const kind = 'RANKED';
  const plan = await post('match-plans', {
    kind,
    answerMode,
    matchId,
    userIds: [userId, rival.userId],
    ...(duel ? { mode: 'QUIZ_DUEL', topicPicks: { [userId]: null, [rival.userId]: null } } : {}),
    rival: consent ? { ...rival, rankedConsent: true } : rival,
    releaseId: activeRelease,
  });
  expect(plan.status, JSON.stringify(plan.body.error)).toBe(201);
  if (duel) expect(plan.body.data.legs).toHaveLength(3);
  const req = {
    kind,
    answerMode,
    matchId,
    seasonId,
    rival,
    questionCount: 10,
    rulesetHash: 'a'.repeat(64),
    status: 'COMPLETED',
    endedAt: new Date(h.clock.now()).toISOString(),
    exposedQuestions: { [userId]: 10, [rival.userId]: 10 },
    players: [
      { userId, total: score, correct: 9, answered: 10, validSubmissions: 10, abandoned: loss },
      { userId: rival.userId, total: 6000, correct: 6, answered: 10, validSubmissions: 10, abandoned: false },
    ],
  };
  const submit = async (body: unknown) =>
    post('settlements', { ...(body as object), summaryHash: await sha256(canonicalJson(body)) });
  expect((await submit({ ...req, rival: { ...rival, rating: rating + 1 } })).status).toBe(409);
  const first = await submit(req);
  expect(first.status, JSON.stringify(first.body.error)).toBe(200);
  expect((await submit(req)).body.data.replayed).toBe(true);
  expect(await h.admin`SELECT user_id FROM game.match_players WHERE match_id=${matchId}`).toEqual([
    { user_id: userId },
  ]);
  expect(await h.admin`SELECT 1 FROM game.question_exposures WHERE user_id=${rival.userId}`).toHaveLength(0);
  const receipt = await call(h, 'GET', '/v1/me/matches/' + matchId + '/rewards', { token: await token(h, userId) });
  expect(receipt.body.data.receipt.rival).toBe(true);
  return first.body.data.result.players[0];
}
it('keeps pre-deployment practice plans unrated even after a retry', async () => {
  const u = uid();
  expect(await play(u, true, releaseId, false, 9000, false)).toMatchObject({ rated: false, delta: 0, coins: 0, xp: 0 });
  expect(await h.admin`SELECT rating,games FROM game.ratings WHERE user_id=${u}`).toEqual([{ rating: 1000, games: 0 }]);
});
function expected(rating: number, games: number, streak: number, abandoned = false, total = 9000) {
  const cfg = DEFAULT_CONFIG;
  const player = { rating, games, streak, total, abandoned };
  const other = { rating, games: 0, streak: 0, total: 6000, abandoned: false };
  const result = ratingChange(
    cfg.rating,
    cfg.rating.performance,
    cfg.tiers,
    player,
    other,
    abandoned || total < 6000 ? 'LOSS' : total === 6000 ? 'DRAW' : 'WIN',
    cfg.rewards.streakBreaker.minOpponentStreak,
  );
  return { rated: true, delta: result.delta, ratingAfter: result.after, ratingParts: result.parts };
}
it('counts ranked wins beyond historical daily, seasonal and tier caps without double counting replays', async () => {
  const u = uid();
  let rating = 1000;
  for (let i = 0; i < 6; i++) {
    const result = expected(rating, i, i);
    expect(await play(u)).toMatchObject(result);
    rating = result.ratingAfter;
  }
  expect(await h.admin`SELECT rating,games,wins,current_win_streak FROM game.ratings WHERE user_id=${u}`).toEqual([
    { rating, games: 6, wins: 6, current_win_streak: 6 },
  ]);
  await h.admin`UPDATE game.ratings SET rating=1498 WHERE user_id=${u}`;
  expect(await play(u)).toMatchObject(expected(1498, 6, 6));
  const hist = await call(h, 'GET', '/v1/me/history?type=MATCH&mode=RANKED', { token: await token(h, u) });
  expect(hist.body.data.matches[0].rival).toBe(true);
});
it('pays, counts and gives medals like any ranked match (Owner 2026-12-31)', async () => {
  const u = uid();
  const auth = { token: await token(h, u) };
  const wins = [];
  for (let i = 0; i < 4; i++) wins.push(await play(u));
  const { rankedWin } = DEFAULT_CONFIG.rewards;
  expect(wins[0]).toMatchObject({
    coins: rankedWin,
    xp: DEFAULT_CONFIG.xp.rankedWin,
    bonus: { medals: 3, first: true },
  });
  // every opponent is a new one, so the limit of three medals games a day against the same player does not apply
  expect(wins[3]).toMatchObject({ bonus: { medals: 3, first: false, chest: 'bronze' } });
  const track = await call(h, 'GET', '/v1/me/ranked-track', auth);
  expect(track.body.data.track).toMatchObject({ weekly: 12, won: true });
  const lost = await play(u, false, releaseId, false, 4000);
  expect(lost).toMatchObject({ outcome: 'LOSS', bonus: { medals: 1 } });
  const left = await play(u, true);
  expect(left).toMatchObject({ coins: 0, xp: 0 });
  expect(left.bonus).toBeUndefined();
  const stats = await call(h, 'GET', '/v1/me/stats', auth);
  expect(stats.body.data.scopes.find((s: { scope: string }) => s.scope === 'RANKED')).toMatchObject({
    games: 6,
    wins: 4,
  });
});
describe('standard ranked scoring', () => {
  const practice = 'rival-practice';
  beforeAll(async () => {
    await publishSynthetic(
      h,
      {
        releaseId: practice,
        seq: 2,
        topics: 3,
        duelTopics: true,
        config: {
          ...TEST_CONFIG_LAYER,
          flags: { cosmeticAssets: true, opponentCosmetics: true },
          shop: { rotation: { sections: { daily: false, weekly: false, featured: false } } },
        },
      },
      releaseId,
    );
  });
  it.each([false, true])(
    'uses human rating changes on both tracks including zero legacy daily limit (duel %s)',
    async (duel) => {
      for (const [abandon, total] of [
        [false, 9000],
        [false, 6000],
        [false, 4000],
        [true, 9000],
      ] as const) {
        const result = await play(uid(), abandon, practice, duel, total);
        expect(result).toMatchObject(expected(1000, 0, 0, abandon, total));
        if (abandon) expect(result).toMatchObject({ coins: 0, xp: 0 });
      }
    },
  );
  it('offers only currently sold, visible shop art and fails closed on revocation or a stale release', async () => {
    const id = uid(),
      release = 'rival-practice';
    const effect = uid();
    const now = h.clock.now();
    const pick = (at = now, rel = release) => rivalLooks(h.api, rel, 'TEXT_ENTRY', at, seededRng(3));
    for (const [version, slot] of [
      [id, 'frame'],
      [effect, 'answer_effect'],
    ] as const) {
      const item = slot + '-test';
      await h.api`INSERT INTO content.cosmetic_asset_versions
    (asset_version_id,asset_id,version,item_type,files,render,min_app_version,rights_ref,first_release_id)
    VALUES (${version},${item},1,${slot},${h.api.json({ icon: { sha256: 'a'.repeat(64) } })},${h.api.json({})},'0.1.0','fixture',${release})`;
      await h.admin`INSERT INTO content.release_shop_items
    (release_id,item_id,item_type,name,description,rarity,currency,price,asset_id,asset_version_id,sort,bundle_items,available_from,available_to,shop_section)
    VALUES (${release},${item},${slot},'測試','','rare','coins',100,${item},${version},3,${[]},${new Date(now)},${new Date(now + 5000)},'PERMANENT')`;
    }
    // A further priced item outside today's rotation must not fill the second slot.
    await h.admin`INSERT INTO content.release_shop_items
    (release_id,item_id,item_type,name,description,rarity,currency,price,asset_id,sort,bundle_items,shop_section)
    VALUES (${release},'pet-off-shelf','tug_pet','寵物','','rare','coins',100,'pet-off-shelf',4,${[]},'ROTATION')`;
    expect(await pick(now - 1)).toBeUndefined();
    expect(await pick()).toEqual({ frame: 'frame-test' });
    const userId = uid(),
      answerMode = 'MULTIPLE_CHOICE';
    const ticket = await call(h, 'POST', '/v1/matchmaking/tickets', {
      token: await token(h, userId),
      body: { answerMode },
    });
    const { ws, seasonId } = ticket.body.data;
    const claims = await verifyToken<WsTicketClaims>(SECRETS.ticket, ws.ticket, now);
    const result = await post('activity-locks/match', {
      matchId: uid(),
      answerMode,
      seasonId,
      releaseId: release,
      rival: true,
      players: [{ userId, lockId: claims!.lid, sessionId: claims!.sid }],
    });
    expect(result.body.data.rivalLooks).toEqual({ frame: 'frame-test' });
    expect(await pick(now, releaseId)).toBeUndefined();
    expect(await pick(now + 5000)).toBeUndefined();
    await h.api`INSERT INTO content.cosmetic_revocations(asset_version_id,action,reason,actor) VALUES (${id},'REVOKE','fixture','owner')`;
    expect(await pick()).toBeUndefined();
    await h.api`INSERT INTO content.cosmetic_revocations(asset_version_id,action,reason,actor) VALUES (${effect},'REVOKE','fixture','owner')`;
    expect(await pick()).toBeUndefined();
  });
});
