// Topic analytics projection (NEW-ANALYTICS-*): turns the API's admin analytics responses into read-only Directus
// rows (ana_topic_stats, ana_topic_trend, ana_question_stats) and builds ana_reports results. Pure functions only;
// index.js does the I/O. Rates arrive as {rate, num, den} with rate null below the minimum sample and are stored as
// a percentage with one decimal, or null (shown empty with a 樣本不足 note).

export const pct = (r) => (r && r.rate !== null && r.rate !== undefined ? Math.round(r.rate * 1000) / 10 : null);
const secs = (ms) => (ms === null || ms === undefined ? null : Math.round(ms / 100) / 10);
const mins = (ms) => (ms === null || ms === undefined ? null : Math.round(ms / 6000) / 10);

export const statId = (window, r) => `${window}|${r.topicId ?? 'ALL'}|${r.answerMode}|${r.difficulty}`;

export function statRow(w, r, readiness, syncedAt) {
  const ready = r.topicId ? readiness.get(r.topicId) : undefined;
  const insufficient = r.started > 0 && pct(r.passRate) === null;
  return {
    id: statId(w.window, r),
    window: w.window,
    topic: r.topicId,
    topic_name: r.name ?? ready?.name ?? null,
    answer_mode: r.answerMode,
    difficulty: r.difficulty,
    players: r.players,
    first_time_players: r.firstTimePlayers,
    started: r.started,
    completed: r.completed,
    passed: r.passed,
    failed: r.failed,
    abandoned: r.abandoned,
    cancelled: r.cancelled,
    completion_rate: pct(r.completionRate),
    pass_rate: pct(r.passRate),
    player_pass_rate: pct(r.playerPassRate),
    first_attempt_pass_rate: pct(r.firstAttemptPassRate),
    three_star_rate: pct(r.threeStarRate),
    abandon_rate: pct(r.abandonRate),
    accuracy: pct(r.accuracy),
    image_accuracy: pct(r.imageAccuracy),
    timeout_rate: pct(r.timeoutRate),
    avg_answer_s: secs(r.avgAnswerMs),
    avg_session_min: mins(r.avgSessionMs),
    attempts_to_first_pass: r.avgAttemptsToFirstPass,
    mc_share: pct(r.mcShare),
    text_share: pct(r.textShare),
    credits_spent: r.creditsSpent,
    reward_coins: r.rewardCoins,
    mastery_players: r.masteryPlayers,
    question_reports: r.questionReports,
    ready_tiers: r.answerMode === 'ALL' && r.difficulty === 'ALL' ? (ready?.readyTiers ?? null) : null,
    total_tiers: r.answerMode === 'ALL' && r.difficulty === 'ALL' ? (ready?.totalTiers ?? null) : null,
    sample_note: insufficient ? `樣本不足（完成 ${r.completed} 場，需 20 場）` : null,
    from_day: w.from,
    to_day: w.to,
    synced_at: syncedAt,
  };
}

/** A live topic nobody played in the window still gets a row (players 0), so cold topics are visible. */
export function zeroRow(w, t, syncedAt) {
  return {
    id: statId(w.window, { topicId: t.topicId, answerMode: 'ALL', difficulty: 'ALL' }),
    window: w.window,
    topic: t.topicId,
    topic_name: t.name,
    answer_mode: 'ALL',
    difficulty: 'ALL',
    players: 0,
    first_time_players: 0,
    started: 0,
    completed: 0,
    passed: 0,
    failed: 0,
    abandoned: 0,
    cancelled: 0,
    ready_tiers: t.readyTiers,
    total_tiers: t.totalTiers,
    sample_note: '這段期間沒有人玩',
    from_day: w.from,
    to_day: w.to,
    synced_at: syncedAt,
  };
}

/** All ana_topic_stats rows of one snapshot. */
export function snapshotRows(snap) {
  const readiness = new Map(snap.topics.map((t) => [t.topicId, t]));
  const rows = [];
  for (const w of snap.windows) {
    const seen = new Set();
    for (const r of w.rows) {
      rows.push(statRow(w, r, readiness, snap.generatedAt));
      if (r.topicId && r.answerMode === 'ALL' && r.difficulty === 'ALL') seen.add(r.topicId);
    }
    for (const t of snap.topics) if (!seen.has(t.topicId)) rows.push(zeroRow(w, t, snap.generatedAt));
  }
  return rows;
}

export function trendRows(snap) {
  const names = new Map(snap.topics.map((t) => [t.topicId, t.name]));
  return snap.trend.map((t) => ({
    id: `${t.period}|${t.topicId ?? 'ALL'}`,
    day: t.period,
    topic: t.topicId,
    topic_name: t.topicId ? (names.get(t.topicId) ?? null) : '全部主題',
    players: t.players,
    started: t.started,
    completed: t.completed,
    passed: t.passed,
    pass_rate: pct(t.passRate),
    credits_spent: t.credits,
    synced_at: snap.generatedAt,
  }));
}

export function questionRows(window, topicId, rows, syncedAt) {
  return rows.map((q) => ({
    id: `${window}|${q.variantId}`,
    window,
    topic: topicId,
    question: q.questionId,
    question_id: q.questionId,
    question_version_id: q.questionVersionId,
    variant_id: q.variantId,
    answer_mode: q.answerMode,
    difficulty: q.difficulty,
    prompt_type: q.promptType,
    shown: q.shown,
    answered: q.answered,
    correct: q.correct,
    wrong: q.wrong,
    timeouts: q.timeouts,
    passes: q.passes,
    accuracy: pct(q.accuracy),
    avg_answer_s: secs(q.avgAnswerMs),
    option_counts: q.optionCounts,
    correct_option: q.correctOptionId,
    reports: q.reports,
    last_reviewed_at: q.lastReviewedAt,
    flags: q.flags,
    flag_count: q.flags.length,
    synced_at: syncedAt,
  }));
}

/** Query string for a saved ana_reports row (empty choices and ALL are left out). */
export function reportQuery(r) {
  const p = new URLSearchParams({ from: String(r.from_day).slice(0, 10), to: String(r.to_day).slice(0, 10) });
  const opt = { topicId: r.topic, answerMode: r.answer_mode, difficulty: r.difficulty, mediaType: r.media_type };
  for (const [k, v] of Object.entries(opt)) if (v) p.set(k, v);
  if (r.audience && r.audience !== 'ALL') p.set('audience', r.audience);
  if (r.player_type && r.player_type !== 'ALL') p.set('playerType', r.player_type);
  if (r.release_id) p.set('releaseId', r.release_id);
  return p.toString();
}

/**
 * Keeps the m2o links (topic, question) only for items this CMS holds; the name and id columns keep the value. A
 * topic published before this CMS existed, or deleted since, must not stop the projection.
 */
export function linkKnown(rows, known) {
  return rows.map((r) => {
    const out = { ...r };
    if (out.topic && !known.topics.has(out.topic)) out.topic = null;
    if ('question' in out && out.question && !known.questions.has(out.question)) out.question = null;
    return out;
  });
}
