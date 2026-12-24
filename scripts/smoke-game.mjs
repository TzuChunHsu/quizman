import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const settings = await readFile(new URL('../.local-dev/settings.json', import.meta.url), 'utf8').then(
  (contents) => JSON.parse(contents),
  (error) => {
    if (error.code !== 'ENOENT') throw error;
    return {};
  },
);

function localUrl(value, protocols) {
  const url = new URL(value);
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'The smoke test requires a loopback URL');
  assert(protocols.includes(url.protocol), 'Unexpected smoke test URL protocol');
  return url;
}

const apiUrl = localUrl(process.env.KA_SMOKE_API_URL ?? `http://127.0.0.1:${settings.apiPort ?? 8797}`, ['http:']);
const authUrl = localUrl(process.env.KA_SMOKE_AUTH_URL ?? apiUrl, ['http:']);
const anonKey = process.env.KA_SMOKE_ANON_KEY ?? settings.anonKey;
const { expo } = JSON.parse(await readFile(new URL('../apps/mobile/app.json', import.meta.url), 'utf8'));
const multiplayerOnly = process.argv.includes('--multiplayer-only');
const TEXT = 'TEXT_ENTRY';
const MC = 'MULTIPLE_CHOICE';

async function jsonRequest(url, { method = 'GET', headers = {}, body } = {}) {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || result.error) {
    const code = result?.error?.code ?? result?.error_code;
    throw new Error(`${method} ${url.pathname} returned HTTP ${response.status}${code ? ` (${code})` : ''}`);
  }
  return result;
}

async function login(index) {
  const email = process.env[`KA_SMOKE_PLAYER_${index + 1}_EMAIL`] ?? settings.playerEmails?.[index];
  const password = process.env[`KA_SMOKE_PLAYER_${index + 1}_PASSWORD`] ?? settings.playerPasswords?.[index];
  if (!email || !password || !anonKey) throw new Error('Missing local Auth settings or smoke-test player credentials');
  const session = await jsonRequest(new URL('/auth/v1/token?grant_type=password', authUrl), {
    method: 'POST',
    headers: { apikey: anonKey },
    body: { email, password },
  });
  assert(typeof session.access_token === 'string', 'Password sign-in did not return an access token');
  return session.access_token;
}

async function api(token, path, body) {
  const headers = { 'X-Client-Version': expo.version, 'X-Protocol': String(expo.extra.protocol) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Idempotency-Key'] = randomUUID();
  const result = await jsonRequest(new URL(`/v1${path}`, apiUrl), {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body,
  });
  return result.data;
}

function assertQuestionSafe(payload, label) {
  assert(
    !/"(?:key|correct|isCorrect|is_correct|correctOptionId|officialAnswer|canonical|canonicalAnswer|canonical_answer|aliases|negatives|explanation|privateText|answerText)"\s*:/.test(
      JSON.stringify(payload),
    ),
    `${label} exposed answer data before reveal`,
  );
}

function answerFor(question, correct = true) {
  const code = /測試題 (\d+)/.exec(question.promptText)?.[1];
  assert(code, 'The smoke test requires the synthetic question bank');
  if (question.answerMode === TEXT) {
    return { answerMode: TEXT, action: 'SUBMIT', answerText: `代號${correct ? code : Number(code) + 100_000}` };
  }
  const option = question.options?.find((item) => item.text === `${correct ? 'A' : 'B'}${code}`);
  assert(option, 'Synthetic choice absent from question');
  return { answerMode: MC, optionId: option.id };
}

// Every read signs the picture link again, so only the path can be compared.
function unsigned(question) {
  if (!question?.media?.url) return question;
  return { ...question, media: { ...question.media, url: question.media.url.split('?')[0] } };
}

async function solo(token, payload, questionCount, firstTopicCoins) {
  const before = await api(token, '/me');
  const quote = await api(token, '/solo/entry-quotes', payload);
  assert.equal(quote.resource, 'play_credit');
  assert.equal(quote.cost, 1);
  const created = await api(token, '/solo/runs', { quoteId: quote.quoteId });
  let { run } = created;
  assert.equal(created.entry.freeSpent + created.entry.reserveSpent, 1);
  const spent = await api(token, '/credits');
  assert.equal(spent.free + spent.reserve, before.credits.free + before.credits.reserve - 1);
  const path = `/solo/runs/${run.runId}`;
  let checkpointCoins = 0;
  let checkpointCount = 0;
  let levelCoins = 0;
  let xp = 0;
  let settlement;
  for (let i = 0; i < questionCount; i++) {
    const opened = await api(token, `${path}/next`, { expectedRevision: run.revision });
    const question = opened.question;
    assert.equal(question?.questionIndex, i);
    assertQuestionSafe(question, `${run.mode} next question`);
    if (i === 0) {
      const resumed = await api(token, path);
      assertQuestionSafe(resumed.question, `${run.mode} open run readback`);
      assert.deepEqual(unsigned(resumed.question), unsigned(question));
    }
    const answer = answerFor(question);
    const judged = await api(token, `${path}/answers`, {
      ...answer,
      questionId: question.questionId,
      variantId: question.variantId,
      expectedRevision: opened.run.revision,
      requestId: randomUUID(),
    });
    assert.equal(judged.correct, true);
    assert(judged.reveal.explanation, 'Solo reveal did not include an explanation');
    if (answer.answerMode === TEXT) assert.equal(judged.reveal.officialAnswer, answer.answerText);
    else assert.equal(judged.reveal.correctOptionId, answer.optionId);
    for (const event of judged.events) {
      if (event.type === 'CHECKPOINT') {
        checkpointCount++;
        checkpointCoins += event.awarded;
      }
      if (event.type === 'LEVEL_CLEARED') {
        xp += event.xp;
        levelCoins += event.awarded ?? 0;
      }
    }
    run = judged.run;
    settlement = judged.settlement;
  }
  if (run.mode === 'CLASSIC') {
    assert(run.score > 0, 'Classic did not record a score');
    assert(run.classic.levelsCleared > 0, 'Classic did not clear a level');
    assert.equal(checkpointCount, 1, 'Classic did not reach the configured checkpoint');
    if (Number(before.xp.total) === 0) assert(checkpointCoins > 0, 'First Classic checkpoint did not award coins');
    ({ run } = await api(token, `${path}/finish`, { expectedRevision: run.revision }));
  } else {
    assert.equal(run.finishReason, 'COMPLETED');
    assert.equal(run.topic.stars, 3);
    assert.equal(run.topic.correct, questionCount);
    const topics = await api(token, '/topics');
    const tier = topics.topics
      .find((topic) => topic.topicId === payload.topicId)
      ?.tiers.find((tier) => tier.answerMode === payload.answerMode && tier.difficulty === payload.difficulty);
    assert.equal(tier?.stars, 3);
    assert.equal(tier?.bestCorrect, questionCount);
  }
  const firstCoins =
    (settlement?.firstClearCoins ?? 0) + (settlement?.secondCoins ?? 0) + (settlement?.firstThreeStarCoins ?? 0);
  if (firstTopicCoins !== undefined) assert.equal(firstCoins, firstTopicCoins);
  const reward = checkpointCoins + levelCoins + firstCoins + (settlement?.repeatCoins ?? 0);
  xp += settlement?.xp ?? 0;
  const [stored, after, history] = await Promise.all([api(token, path), api(token, '/me'), api(token, '/me/history')]);
  assert.equal(run.state, 'FINISHED');
  assert.deepEqual(stored.run, run);
  assert.equal(Number(history.runs.find((row) => row.run_id === run.runId)?.score), run.score);
  assertRewardPersisted(before, after, reward);
  assert.equal(Number(after.xp.total) - Number(before.xp.total), xp, `${run.mode} XP did not persist`);
  const score = run.topic ? `${run.topic.correct} correct, ${run.topic.stars} stars` : `score ${run.score}`;
  console.log(
    `${run.mode} ${run.answerMode} finished ${questionCount} questions, spent 1 credit, ${score}, coins +${reward}`,
  );
}

function assertRewardPersisted(before, after, reward) {
  const earned = Number(after.wallet.coins) - Number(before.wallet.coins);
  // A level milestone can independently credit coins in the same transaction.
  if (before.xp.level === after.xp.level) assert.equal(earned, reward);
  else assert(earned >= reward, 'Reported reward is missing from the wallet');
}

function socket(ticket, label) {
  const ws = new WebSocket(localUrl(ticket.url, ['ws:']), ['ka.v1', `t.${ticket.ticket}`]);
  const messages = [];
  let closed = false;
  let failure;
  ws.addEventListener('open', () => send('JOIN', {}));
  ws.addEventListener('close', () => {
    closed = true;
  });
  ws.addEventListener('error', () => {
    failure = new Error(`${label} WebSocket failed`);
  });
  ws.addEventListener('message', (event) => {
    try {
      const message = JSON.parse(event.data);
      if (message.type === 'ERROR') throw new Error(`${label} received ${message.payload.code}`);
      if (['QUESTION', 'ANSWER_ACK', 'PLAYER_LOCKED', 'MATCH_START', 'DEADLINE_REVISION'].includes(message.type)) {
        assertQuestionSafe(message.payload, `${label} ${message.type}`);
      }
      if (message.type === 'SNAPSHOT' && message.payload.phase === 'QUESTION') {
        assert.equal(message.payload.reveal, null);
        assertQuestionSafe(message.payload, `${label} in-question snapshot`);
      }
      messages.push(message);
    } catch (error) {
      failure = error;
    }
  });

  function send(type, payload) {
    assert.equal(ws.readyState, WebSocket.OPEN, `${label} is not open for ${type}`);
    const requestId = randomUUID();
    ws.send(JSON.stringify({ v: 1, type, requestId, payload }));
    return requestId;
  }

  async function wait(type, matches = () => true, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    do {
      if (failure) throw failure;
      const found = messages.find((message) => message.type === type && matches(message));
      if (found) return found;
      if (closed) throw new Error(`${label} closed while waiting for ${type}`);
      await delay(15);
    } while (Date.now() < deadline);
    const recentTypes = messages
      .slice(-6)
      .map((message) => message.type)
      .join(', ');
    throw new Error(`${label} timed out waiting for ${type} (recent messages: ${recentTypes})`);
  }

  const latest = (type) => messages.findLast((message) => message.type === type);

  return { send, wait, latest, close: () => ws.close() };
}

async function settleMatch(tokens, profiles, end, kind, answerMode, config) {
  const { matchId, standings } = end;
  const entries = await Promise.all(
    tokens.map(async (token) => {
      for (let i = 0; i < 40; i++) {
        const history = await api(token, '/me/history');
        const entry = history.matches.find((row) => row.match_id === matchId);
        if (entry) {
          const hasEarlierMatch = history.matches.some((row) => row.kind === kind && row.match_id !== matchId);
          return { entry, hasEarlierMatch };
        }
        await delay(250);
      }
      throw new Error(`${kind} ended on the socket but did not settle in player history`);
    }),
  );
  const balances = await Promise.all(tokens.map((token) => api(token, '/me')));
  for (const [index, { entry, hasEarlierMatch }] of entries.entries()) {
    const player = profiles[index];
    const standing = standings.find((item) => item.userId === player.userId);
    assert.equal(entry.kind, kind);
    assert.equal(entry.status, 'COMPLETED');
    assert.equal(Number(entry.total), standing.total);
    assert.equal(entry.correct, standing.correct);
    assert.equal(entry.rank, standing.rank);
    const coins = Number(entry.coins_awarded);
    assertRewardPersisted(player, balances[index], coins);
    if (kind === 'ROOM') {
      assert(coins >= 0 && coins <= config.rewards.friendMatch, 'Room reward exceeds configured amount');
      if (!hasEarlierMatch) assert.equal(coins, config.rewards.friendMatch);
    } else {
      const rating = balances[index].ratings.find((row) => row.answerMode === answerMode);
      const beforeRating = player.ratings.find((row) => row.answerMode === answerMode);
      assert.equal(rating.games, (beforeRating?.games ?? 0) + 1);
      assert(
        standing.rank === 1 ? entry.rating_delta > 0 : entry.rating_delta < 0,
        'Incorrect ranked rating direction',
      );
      if (beforeRating) assert.equal(rating.rating - beforeRating.rating, entry.rating_delta);
      if (!hasEarlierMatch) assert.equal(coins, config.rewards.rankedWDL[standing.rank === 1 ? 0 : 2]);
    }
  }
  const playerScores = profiles.map(
    (profile) => standings.find((standing) => standing.userId === profile.userId).total,
  );
  console.log(
    `${kind} ${answerMode} ${matchId} persisted scores ${playerScores.join('/')}, coins +${entries.map(({ entry }) => entry.coins_awarded).join('/+')}${kind === 'RANKED' ? `, Elo ${entries.map(({ entry }) => entry.rating_delta).join('/')}` : ''}`,
  );
}

async function playMatch(tokens, config, tickets, profiles, { kind, answerMode, questionCount, winner }) {
  const clients = tickets.map((ticket, i) => socket(ticket, `${kind} player ${i + 1}`));
  try {
    if (kind === 'ROOM') {
      await Promise.all(clients.map((client) => client.wait('SNAPSHOT')));
      clients[1].send('READY', { ready: true });
      await clients[0].wait(
        'LOBBY',
        ({ payload }) =>
          payload.players.length === 2 &&
          payload.players.some((player) => player.userId === profiles[1].userId && player.ready),
      );
      clients[0].send('START', {});
    }
    const [start, opponentStart] = await Promise.all(clients.map((client) => client.wait('MATCH_START')));
    assert.deepEqual(start.payload, opponentStart.payload);
    assert.equal(start.payload.questionCount, questionCount);
    assert.equal(start.payload.answerMode, answerMode);
    for (let i = 0; i < questionCount; i++) {
      const questions = await Promise.all(
        clients.map((client) => client.wait('QUESTION', ({ payload }) => payload.questionIndex === i)),
      );
      assert.deepEqual(questions[0].payload, questions[1].payload);
      const question = questions[0].payload;
      assert.equal(question.answerMode, answerMode);

      // The second player passes once. Inspect a resume before the host can trigger reveal.
      const passIndex = kind === 'ROOM' && i === 0 ? 1 : -1;
      async function submit(index) {
        const answer =
          index === passIndex
            ? { answerMode, action: 'PASS' }
            : answerFor(question, kind === 'ROOM' || index === winner);
        const requestId = clients[index].send('ANSWER', { questionIndex: i, ...answer });
        const ack = await clients[index].wait('ANSWER_ACK', (message) => message.requestId === requestId);
        assert.equal(ack.payload.questionIndex, i);
        assert.equal(ack.payload.locked, true);
      }
      if (passIndex === 1) {
        await submit(1);
        const roomId = new URL(tickets[1].url).pathname.split('/')[2];
        assert(roomId, 'Missing room ID for reconnect');
        clients[1].close();
        const renewed = await api(tokens[1], `/rooms/${roomId}/ticket`, {});
        assert.notEqual(renewed.ws.ticket, tickets[1].ticket, 'Reconnect reused the original ticket');
        clients[1] = socket(renewed.ws, 'ROOM player 2 reconnected');
        await clients[1].wait('SNAPSHOT', ({ payload }) => payload.phase === 'QUESTION');
        const resumeId = clients[1].send('RESUME', { lastSeq: questions[1].seq });
        const snapshot = await clients[1].wait('SNAPSHOT', (message) => message.requestId === resumeId);
        assert.equal(snapshot.payload.phase, 'QUESTION');
        assert.equal(snapshot.payload.myAnswer.locked, true);
        console.log(
          'Friend-room socket reconnected with a renewed ticket and recovered its locked answer before reveal',
        );
        await submit(0);
      } else {
        await Promise.all(clients.map((_, index) => submit(index)));
      }
      const [revealed, opponentReveal] = await Promise.all(
        clients.map((client) => client.wait('REVEAL', ({ payload }) => payload.questionIndex === i)),
      );
      assert.deepEqual(revealed.payload, opponentReveal.payload);
      const correctAnswer = answerFor(question);
      if (answerMode === TEXT) assert.equal(revealed.payload.officialAnswer, correctAnswer.answerText);
      else assert.equal(revealed.payload.correctOptionId, correctAnswer.optionId);
      if (passIndex === 1) {
        const passed = revealed.payload.results.find((row) => row.userId === profiles[1].userId);
        assert.equal(passed?.correct, false);
        assert.equal(passed.points, 0);
        assert.equal(passed.optionId, null);
      }
    }
    const [end, opponentEnd] = await Promise.all(clients.map((client) => client.wait('MATCH_END')));
    assert.deepEqual(end.payload, opponentEnd.payload);
    assert.equal(end.payload.status, 'COMPLETED');
    const expectedCorrect =
      kind === 'ROOM'
        ? [questionCount, questionCount - 1]
        : profiles.map((_, index) => (index === winner ? questionCount : 0));
    profiles.forEach((player, index) => {
      const standing = end.payload.standings.find((standing) => standing.userId === player.userId);
      assert.equal(standing?.correct, expectedCorrect[index]);
    });
    await settleMatch(tokens, profiles, end.payload, kind, answerMode, config);
  } finally {
    clients.forEach((client) => client.close());
  }
}

// 極限攻防 has no shared question list: each player picks a topic, then they answer in turn against their own clock.
async function playDuel(tokens, config, tickets, profiles, winner) {
  const clients = tickets.map((ticket, i) => socket(ticket, `DUEL player ${i + 1}`));
  try {
    if (config.quizDuel.rankedTopicPick) {
      const offers = await Promise.all(clients.map((client) => client.wait('DUEL_TOPICS')));
      clients.forEach((client, i) =>
        client.send('DUEL_PICK_TOPIC', {
          topicId: offers[i].payload.options[i % offers[i].payload.options.length].topicId,
        }),
      );
    }
    await Promise.all(clients.map((client) => client.wait('MATCH_START', undefined, 40_000)));
    const deadline = Date.now() + 240_000;
    let answeredRev = -1;
    let turns = 0;
    while (!clients[0].latest('MATCH_END') && Date.now() < deadline) {
      const update = clients[0].latest('DUEL_UPDATE')?.payload;
      if (update?.duel.phase === 'TURN' && update.duel.rev > answeredRev) {
        const { duel, questions } = update;
        const index = profiles.findIndex((player) => player.userId === duel.active);
        const question = questions[duel.current[duel.active]];
        assertQuestionSafe(question, 'duel question');
        answeredRev = duel.rev;
        turns++;
        const { answerText } = answerFor(question, index === winner);
        clients[index].send('DUEL_ANSWER', { rev: duel.rev, answerText });
      }
      await delay(100);
    }
    const [end, opponentEnd] = await Promise.all(clients.map((client) => client.wait('MATCH_END')));
    assert.deepEqual(end.payload, opponentEnd.payload);
    assert.equal(end.payload.status, 'COMPLETED');
    assert.equal(end.payload.standings.find((row) => row.rank === 1)?.userId, profiles[winner].userId);
    console.log(`Duel finished after ${turns} answers`);
    await settleMatch(tokens, profiles, end.payload, 'RANKED', TEXT, config);
  } finally {
    clients.forEach((client) => client.close());
  }
}

async function waitForRankedSeason(answerMode) {
  const deadline = Date.now() + 70_000;
  do {
    const season = await api(null, `/leaderboards/ranked?answerMode=${answerMode}`);
    if (season.seasonId) return season.seasonId;
    await delay(1_000);
  } while (Date.now() < deadline);
  throw new Error('Ranked has no active season after the local scheduler interval');
}

async function playRanked(tokens, config, profiles, answerMode) {
  const seasonId = await waitForRankedSeason(answerMode);
  const tickets = await Promise.all(tokens.map((token) => api(token, '/matchmaking/tickets', { answerMode })));
  assert.equal(tickets[0].seasonId, seasonId);
  assert.equal(tickets[1].seasonId, seasonId);
  const queues = tickets.map((ticket, i) => socket(ticket.ws, `${answerMode} queue player ${i + 1}`));
  try {
    await Promise.all(
      queues.map((queue) => queue.wait('QUEUE_STATUS', ({ payload }) => payload.status === 'SEARCHING')),
    );
    const found = await Promise.all(queues.map((queue) => queue.wait('MATCH_FOUND', undefined, 75_000)));
    assert.equal(found[0].payload.matchId, found[1].payload.matchId);
    console.log(`Both players matched in ${answerMode}`);
    const matchTickets = found.map((message) => message.payload.ws);
    const winner = tickets[0].rating <= tickets[1].rating ? 0 : 1;
    if (answerMode === TEXT && config.flags.quizDuel) {
      await playDuel(tokens, config, matchTickets, profiles, winner);
      return;
    }
    await playMatch(tokens, config, matchTickets, profiles, {
      kind: 'RANKED',
      answerMode,
      questionCount: (answerMode === MC ? config.pvp.mc : config.pvp.text).questionCount,
      winner,
    });
  } finally {
    queues.forEach((queue) => queue.close());
  }
}

async function main() {
  const [{ config }, tokens] = await Promise.all([api(null, '/config'), Promise.all([login(0), login(1)])]);
  const profiles = () => Promise.all(tokens.map((token) => api(token, '/me')));
  const [first, second] = await profiles();
  assert.notEqual(first.userId, second.userId, 'The smoke test requires two accounts');
  assert(first.userId && second.userId && !first.isGuest && !second.isGuest, 'Registered profiles were not returned');
  console.log('Two local players signed in with passwords and loaded their registered profiles');

  const { topics, questionCount } = await api(tokens[1], '/topics');
  const available = topics
    .filter((topic) => topic.slug.startsWith('synthetic-'))
    .flatMap((topic) =>
      topic.tiers.filter((tier) => tier.answerMode === TEXT && tier.available).map((tier) => ({ topic, tier })),
    );
  const selected =
    available.find(({ topic }) => topic.tiers.every((tier) => tier.plays === 0)) ??
    available.find(({ tier }) => tier.plays === 0) ??
    available[0];
  assert(selected, 'No synthetic topic with an available text-entry tier');
  const { topic, tier } = selected;
  const { difficulty } = tier;
  if (!multiplayerOnly) {
    await solo(
      tokens[0],
      { mode: 'CLASSIC', answerMode: MC },
      config.classic.questionsPerLevel * config.classic.checkpoint.everyLevels,
    );
    const firstTopicCoins =
      tier.plays === 0
        ? config.topic.firstClearCoins[difficulty] + config.topic.firstThreeStarCoins[difficulty]
        : tier.stars === 3
          ? 0
          : undefined;
    await solo(
      tokens[1],
      { mode: 'TOPIC', answerMode: TEXT, topicId: topic.topicId, difficulty },
      questionCount,
      firstTopicCoins,
    );
  }

  const roomSettings = {
    answerMode: TEXT,
    topicIds: [topic.topicId],
    difficulty,
    questionCount: config.room.allowedQuestionCounts[0],
    timeLimitMs: config.room.defaultTimeMs[TEXT],
    maxPlayers: 2,
  };
  const roomProfiles = await profiles();
  const room = await api(tokens[0], '/rooms', roomSettings);
  const joined = await api(tokens[1], '/rooms/join', { code: room.code });
  assert.equal(room.roomId, joined.roomId);
  await playMatch(tokens, config, [room.ws, joined.ws], roomProfiles, { kind: 'ROOM', ...roomSettings });

  for (const answerMode of [MC, TEXT]) await playRanked(tokens, config, await profiles(), answerMode);
}

main().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
});
