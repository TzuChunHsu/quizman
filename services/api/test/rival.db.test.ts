import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { canonicalJson, sha256, verifyToken, type WsTicketClaims } from '@ka/shared';
import { seededRng } from '@ka/game-engine';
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
async function play(userId: string, loss = false, activeRelease = releaseId, duel = false) {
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
    rival,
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
      { userId, total: 9000, correct: 9, answered: 10, validSubmissions: 10, abandoned: loss },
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
it('limits credited gains and never awards human qualifications', async () => {
  const u = uid();
  expect(await play(u)).toMatchObject({ rated: true, delta: 8 });
  expect(await play(u)).toMatchObject({ rated: true, delta: 4 });
  expect(await play(u)).toMatchObject({ rated: false, delta: 0, coins: 0, xp: 0 });
  expect(await h.admin`SELECT rating,games,wins,current_win_streak FROM game.ratings WHERE user_id=${u}`).toEqual([
    { rating: 1012, games: 0, wins: 0, current_win_streak: 0 },
  ]);
  const hist = await call(h, 'GET', '/v1/me/history?type=MATCH&mode=RANKED', { token: await token(h, u) });
  expect(hist.body.data.matches[0].rival).toBe(true);
});
it('charges a forfeit against the same daily quota and stops at the rating ceiling', async () => {
  const u = uid();
  expect(await play(u, true)).toMatchObject({ rated: true, delta: -8, coins: 0, xp: 0 });
  expect(await play(u)).toMatchObject({ rated: true, delta: 8 });
  expect(await play(u)).toMatchObject({ rated: false, delta: 0 });
  const v = uid();
  await play(v);
  await h.admin`UPDATE game.ratings SET rating=1498 WHERE user_id=${v}`;
  expect(await play(v)).toMatchObject({ ratingAfter: 1499, delta: 1 });
});

describe('opt-in practice', () => {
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
  it('settles choice wins, forfeits and typed matches without rating or rewards', async () => {
    const config = await call(h, 'GET', '/v1/config');
    expect(config.body.data.config.rivals).toMatchObject({ MULTIPLE_CHOICE: true, TEXT_ENTRY: true, daily: 0 });
    const u = uid();
    expect(await play(u, false, practice, true)).toMatchObject({ rated: false, delta: 0, coins: 0, xp: 0 });
    for (const abandon of [false, true]) {
      expect(await play(u, abandon, practice)).toMatchObject({
        rated: false,
        delta: 0,
        coins: 0,
        xp: 0,
        ratingBefore: 1000,
        ratingAfter: 1000,
      });
    }
  });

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
    expect(await pick()).toEqual({ frame: 'frame-test', answer_effect: 'answer_effect-test' });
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
    expect(result.body.data.rivalLooks).toEqual({ frame: 'frame-test', answer_effect: 'answer_effect-test' });
    expect(await pick(now, releaseId)).toBeUndefined();
    expect(await pick(now + 5000)).toBeUndefined();
    await h.api`INSERT INTO content.cosmetic_revocations(asset_version_id,action,reason,actor) VALUES (${id},'REVOKE','fixture','owner')`;
    expect(await pick()).toEqual({ answer_effect: 'answer_effect-test' });
    await h.api`INSERT INTO content.cosmetic_revocations(asset_version_id,action,reason,actor) VALUES (${effect},'REVOKE','fixture','owner')`;
    expect(await pick()).toBeUndefined();
  });
});
