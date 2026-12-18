/**
 * V8 §4 operations dashboards (docs/DASHBOARDS.md): players and retention, gameplay and content, economy and live ops,
 * operational health. Every figure is read from the game database when the CMS syncs (aggregates only, never a player
 * id), and carries a status: EXACT, LOWER_BOUND (part of its window predates tracking) or NO_DATA (the source is not
 * there yet, e.g. before a migration). Nothing is estimated from samples and nothing is a placeholder.
 *
 * The economy fold (runEconomyFoldJob) reads economy.ledger and economy.play_credit_ledger by primary key from a cursor
 * and adds each row once into analytics.economy_daily, in the same transaction that moves the cursor.
 */
import type { AnySql, Sql } from '@ka/db';
import { dayKey } from '@ka/shared';
import { activityAvailable, economyDailyAvailable, supportRequestsPresent, v8OperationsAvailable } from './schema-caps';

async function tableExists(sql: AnySql, name: string): Promise<boolean> {
  const [row] = await sql<{ ok: boolean }[]>`SELECT to_regclass(${name}) IS NOT NULL AS ok`;
  return !!row?.ok;
}

const DAY = 86_400_000;
const TAIPEI = 'Asia/Taipei';
/** Rows per ledger per fold step, and steps per scheduler tick. */
export const ECONOMY_FOLD_BATCH = 5000;
export const ECONOMY_FOLD_MAX_STEPS = 10;
/**
 * A ledger row is folded only once its transaction is surely committed: the runtime role ends any statement after
 * 15 s and any idle transaction after 20 s (migration 0022), so no transaction that started this long ago can still
 * add a row with a lower id. The fold stops at the first row younger than this.
 */
export const ECONOMY_SETTLE_MS = 10 * 60_000;
export const ECONOMY_RETENTION_DAYS = 730;

export type MetricStatus = 'EXACT' | 'LOWER_BOUND' | 'NO_DATA';
export type Board = 'players' | 'gameplay' | 'economy' | 'health';

export interface Kpi {
  id: string;
  board: Board;
  sort: number;
  label: string;
  value: number | null;
  unit: string;
  status: MetricStatus;
  note: string;
}

export interface EconomyDay {
  day: string;
  currency: 'coins' | 'gems' | 'credits';
  sourceType: string;
  /** zh-TW name for the operator (SOURCE_LABELS; an unknown source shows its code) */
  sourceLabel: string;
  credited: number;
  debited: number;
  entries: number;
}

const addDays = (day: string, n: number) => dayKey(Date.parse(`${day}T12:00:00+08:00`) + n * DAY);
const taipeiStart = (day: string) => new Date(`${day}T00:00:00+08:00`);

// ------------------------------------------------------------------------------------------------ economy fold

interface FoldCursor {
  ledgerId: number;
  creditId: number;
}

async function foldCursor(sql: AnySql): Promise<FoldCursor> {
  const [row] = await sql<{ ledger: string | null; credit: string | null }[]>`
    SELECT last_result->>'ledgerId' AS ledger, last_result->>'creditId' AS credit
    FROM analytics.job_state WHERE name = 'economy_daily' FOR UPDATE`;
  return { ledgerId: Number(row?.ledger ?? 0), creditId: Number(row?.credit ?? 0) };
}

/**
 * One step: up to ECONOMY_FOLD_BATCH rows of each ledger after the cursor, cut at the first row that is not settled
 * yet, folded into economy_daily and the cursor moved, all in one transaction. Returns how many rows it folded.
 */
async function foldStep(sql: Sql, now: number): Promise<{ ledger: number; credits: number }> {
  const settled = new Date(now - ECONOMY_SETTLE_MS);
  return sql.begin(async (tx) => {
    await tx`INSERT INTO analytics.job_state (name, cursor_at, last_result)
             VALUES ('economy_daily', ${new Date(now)}, '{"ledgerId":0,"creditId":0}'::jsonb)
             ON CONFLICT (name) DO NOTHING`;
    const cur = await foldCursor(tx);
    const [l] = await tx<{ last: string | null; n: number }[]>`
      WITH batch AS (
        SELECT id, currency, delta, source_type, created_at FROM economy.ledger
        WHERE id > ${cur.ledgerId} ORDER BY id LIMIT ${ECONOMY_FOLD_BATCH}),
      cut AS (SELECT min(id) AS id FROM batch WHERE created_at >= ${settled}),
      ready AS (SELECT b.* FROM batch b, cut WHERE cut.id IS NULL OR b.id < cut.id),
      folded AS (
        INSERT INTO analytics.economy_daily AS e (day, currency, source_type, credited, debited, entries)
        SELECT (created_at AT TIME ZONE ${TAIPEI})::date, currency, source_type,
               sum(greatest(delta, 0)), sum(greatest(-delta, 0)), count(*)
        FROM ready GROUP BY 1, 2, 3
        ON CONFLICT (day, currency, source_type) DO UPDATE SET credited = e.credited + EXCLUDED.credited,
          debited = e.debited + EXCLUDED.debited, entries = e.entries + EXCLUDED.entries
        RETURNING 1)
      SELECT max(id)::text AS last, count(*)::int AS n FROM ready`;
    const [c] = await tx<{ last: string | null; n: number }[]>`
      WITH batch AS (
        SELECT id, free_delta + reserve_delta AS delta, source_type, created_at FROM economy.play_credit_ledger
        WHERE id > ${cur.creditId} ORDER BY id LIMIT ${ECONOMY_FOLD_BATCH}),
      cut AS (SELECT min(id) AS id FROM batch WHERE created_at >= ${settled}),
      ready AS (SELECT b.* FROM batch b, cut WHERE cut.id IS NULL OR b.id < cut.id),
      folded AS (
        INSERT INTO analytics.economy_daily AS e (day, currency, source_type, credited, debited, entries)
        SELECT (created_at AT TIME ZONE ${TAIPEI})::date, 'credits', source_type,
               sum(greatest(delta, 0)), sum(greatest(-delta, 0)), count(*)
        FROM ready GROUP BY 1, 2, 3
        ON CONFLICT (day, currency, source_type) DO UPDATE SET credited = e.credited + EXCLUDED.credited,
          debited = e.debited + EXCLUDED.debited, entries = e.entries + EXCLUDED.entries
        RETURNING 1)
      SELECT max(id)::text AS last, count(*)::int AS n FROM ready`;
    const next = {
      ledgerId: l?.last ? Number(l.last) : cur.ledgerId,
      creditId: c?.last ? Number(c.last) : cur.creditId,
    };
    await tx`UPDATE analytics.job_state SET cursor_at = ${new Date(now)}, updated_at = now(),
               last_result = ${tx.json(next)} WHERE name = 'economy_daily'`;
    return { ledger: l?.n ?? 0, credits: c?.n ?? 0 };
  });
}

/** The scheduled step: fold until caught up or ECONOMY_FOLD_MAX_STEPS, then prune aggregates past retention. */
export async function runEconomyFoldJob(sql: Sql, now: number) {
  if (!(await economyDailyAvailable(sql))) return { applied: false as const };
  let ledger = 0;
  let credits = 0;
  for (let i = 0; i < ECONOMY_FOLD_MAX_STEPS; i++) {
    const r = await foldStep(sql, now);
    ledger += r.ledger;
    credits += r.credits;
    if (r.ledger < ECONOMY_FOLD_BATCH && r.credits < ECONOMY_FOLD_BATCH) break;
  }
  const pruned = (
    await sql`DELETE FROM analytics.economy_daily
              WHERE day < ${addDays(dayKey(now), -ECONOMY_RETENTION_DAYS)}::date`
  ).count;
  return { applied: true as const, ledger, credits, pruned };
}

/** The newest `days` Taipei days of the fold, newest first. */
export async function economySeries(sql: AnySql, now: number, days = 90): Promise<EconomyDay[]> {
  if (!(await economyDailyAvailable(sql))) return [];
  const from = addDays(dayKey(now), -(days - 1));
  const rows = await sql<
    {
      day: string;
      currency: EconomyDay['currency'];
      source_type: string;
      credited: string;
      debited: string;
      entries: number;
    }[]
  >`SELECT day::text, currency, source_type, credited::text, debited::text, entries FROM analytics.economy_daily
    WHERE day >= ${from}::date ORDER BY day DESC, currency, source_type`;
  return rows.map((r) => ({
    day: r.day,
    currency: r.currency,
    sourceType: r.source_type,
    sourceLabel: SOURCE_LABELS[r.source_type] ?? r.source_type,
    credited: Number(r.credited),
    debited: Number(r.debited),
    entries: r.entries,
  }));
}

// ------------------------------------------------------------------------------------------------ figures

/** Readable names for ledger sources in the economy board (unknown sources show their code). */
export const SOURCE_LABELS: Record<string, string> = {
  INITIAL_GRANT: '新手贈送',
  MATCH_REWARD: '對戰獎勵',
  CLASSIC_LEVEL: '經典通關',
  TOPIC_SECOND: '主題首次二星',
  TOPIC_REPEAT: '主題挑戰',
  CHEST_DUPLICATE: '寶箱重複補償',
  CHECKPOINT: '單人關卡獎勵',
  LEVEL_UP: '升級獎勵',
  LEVEL_MILESTONE: '等級里程碑',
  DAILY_PLAYS: '每日遊玩獎勵',
  WEEKLY_SUPPLY: '每週補給',
  THREE_STAR_REFILL: '三星回補',
  STREAK_BREAKER: '連敗保護',
  AD_REWARD: '廣告獎勵',
  AD_DOUBLE: '廣告加倍',
  SHOP_PURCHASE: '商城購買',
  ENTRY: '入場費',
  ENTRY_REFUND: '入場費退還',
  REVIVE: '復活',
  CREDIT_EXCHANGE: '靈感兌換',
  REGEN: '靈感回復',
  PASS_DAILY: '月卡每日',
  PASS_REFUND: '月卡退款',
  IAP: '內購',
  IAP_BUNDLE: '內購組合',
  IAP_REFUND: '內購退款',
  PENDING_CLAIM: '待領取補發',
  MAIL_REWARD: '信件獎勵',
  REDEEM: '兌換碼',
  COMPENSATION: '後台補償',
  CLAWBACK: '收回',
  NICKNAME_CHANGE: '改名',
  TOPIC_FIRST_CLEAR: '主題首次過關',
  TOPIC_FIRST_THREE_STAR: '主題首次三星',
};

const CURRENCY_LABEL: Record<EconomyDay['currency'], string> = { coins: '金幣', gems: '汪鑽', credits: '靈感' };

function kpi(
  board: Board,
  sort: number,
  id: string,
  label: string,
  value: number | null,
  unit: string,
  status: MetricStatus,
  note = '',
): Kpi {
  return { id, board, sort, label, value, unit, status, note };
}

const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

async function playerFigures(sql: AnySql, now: number): Promise<Kpi[]> {
  const today = dayKey(now);
  const [p] = await sql<{ registered: number; guests: number; new_today: number; new_7d: number; new_30d: number }[]>`
    SELECT count(*) FILTER (WHERE NOT is_guest)::int AS registered,
           count(*) FILTER (WHERE is_guest)::int AS guests,
           count(*) FILTER (WHERE created_at >= ${taipeiStart(today)})::int AS new_today,
           count(*) FILTER (WHERE created_at >= ${taipeiStart(addDays(today, -6))})::int AS new_7d,
           count(*) FILTER (WHERE created_at >= ${taipeiStart(addDays(today, -29))})::int AS new_30d
    FROM game.profiles WHERE deleted_at IS NULL`;
  const out: Kpi[] = [
    kpi('players', 1, 'players.registered', '已綁定帳號的玩家', p!.registered, '人', 'EXACT', '不含已刪除帳號'),
    kpi('players', 2, 'players.guests', '訪客玩家', p!.guests, '人', 'EXACT', '尚未綁定 Google／Apple／Facebook'),
    kpi('players', 3, 'players.new_today', '今日新玩家', p!.new_today, '人', 'EXACT', `台北時間 ${today}`),
    kpi('players', 4, 'players.new_7d', '近 7 天新玩家', p!.new_7d, '人', 'EXACT', ''),
    kpi('players', 5, 'players.new_30d', '近 30 天新玩家', p!.new_30d, '人', 'EXACT', ''),
  ];
  if (!(await activityAvailable(sql))) {
    for (const [i, n] of [1, 7, 30].entries())
      out.push(
        kpi(
          'players',
          10 + i,
          `players.retention_d${n}`,
          `D${n} 留存`,
          null,
          '%',
          'NO_DATA',
          '活躍玩家統計尚未啟用（需要 0051）',
        ),
      );
    return out;
  }
  const [st] = await sql<{ tracked_from: string | null }[]>`
    SELECT last_result->>'trackedFrom' AS tracked_from FROM analytics.job_state WHERE name = 'player_activity'`;
  const trackedFrom = st?.tracked_from ?? null;
  for (const [i, n] of [1, 7, 30].entries()) {
    // cohorts: players who signed up on one of the 7 newest Taipei days whose day N has fully ended
    const last = addDays(today, -n - 1);
    const first = addDays(last, -6);
    const [r] = await sql<{ cohort: number; retained: number }[]>`
      SELECT count(*)::int AS cohort, count(a.user_id)::int AS retained
      FROM game.profiles p
      LEFT JOIN analytics.player_activity_days a
        ON a.user_id = p.user_id AND a.day = (p.created_at AT TIME ZONE ${TAIPEI})::date + ${n}::int
      WHERE p.created_at >= ${taipeiStart(first)} AND p.created_at < ${taipeiStart(addDays(last, 1))}
        AND p.deleted_at IS NULL`;
    const window = `${first}～${last} 註冊的 ${r!.cohort} 人，第 ${n} 天回來玩的比例`;
    if (!trackedFrom || addDays(first, n) < trackedFrom)
      out.push(
        kpi(
          'players',
          10 + i,
          `players.retention_d${n}`,
          `D${n} 留存`,
          null,
          '%',
          'NO_DATA',
          `活躍統計從 ${trackedFrom ?? '（尚未開始）'} 起才完整；${window}`,
        ),
      );
    else
      out.push(
        kpi(
          'players',
          10 + i,
          `players.retention_d${n}`,
          `D${n} 留存`,
          pct(r!.retained, r!.cohort),
          '%',
          r!.cohort > 0 ? 'EXACT' : 'NO_DATA',
          window,
        ),
      );
  }
  return out;
}

async function gameplayFigures(sql: AnySql, now: number): Promise<Kpi[]> {
  const from = new Date(now - 7 * DAY);
  const [s] = await sql<
    {
      classic: number;
      classic_players: number;
      classic_done: number;
      topic: number;
      topic_players: number;
      topic_done: number;
    }[]
  >`
    SELECT count(*) FILTER (WHERE mode = 'CLASSIC')::int AS classic,
           count(DISTINCT user_id) FILTER (WHERE mode = 'CLASSIC')::int AS classic_players,
           count(*) FILTER (WHERE mode = 'CLASSIC' AND state = 'FINISHED')::int AS classic_done,
           count(*) FILTER (WHERE mode = 'TOPIC')::int AS topic,
           count(DISTINCT user_id) FILTER (WHERE mode = 'TOPIC')::int AS topic_players,
           count(*) FILTER (WHERE mode = 'TOPIC' AND state = 'FINISHED')::int AS topic_done
    FROM game.solo_runs WHERE started_at >= ${from}`;
  const [m] = await sql<{ ranked: number; rooms: number; aborted: number }[]>`
    SELECT count(*) FILTER (WHERE kind = 'RANKED' AND status = 'COMPLETED')::int AS ranked,
           count(*) FILTER (WHERE kind = 'ROOM' AND status = 'COMPLETED')::int AS rooms,
           count(*) FILTER (WHERE status <> 'COMPLETED')::int AS aborted
    FROM game.matches WHERE ended_at >= ${from}`;
  // 逛三園 history arrived in migration 0041; a database before it reports NO_DATA instead of failing
  const [cs] = (await tableExists(sql, 'game.cs_match_history'))
    ? await sql<{ matches: number; players: number }[]>`
        SELECT count(DISTINCT match_id)::int AS matches, count(DISTINCT user_id)::int AS players
        FROM game.cs_match_history WHERE ended_at >= ${from}`
    : [{ matches: -1, players: 0 }];
  const [c] = await sql<{ pending: number; review: number }[]>`
    SELECT count(*) FILTER (WHERE status = 'PENDING')::int AS pending,
           count(*) FILTER (WHERE status = 'NEEDS_REVIEW')::int AS review
    FROM game.cs_candidate_answers WHERE status IN ('PENDING', 'NEEDS_REVIEW')`;
  const [rep] = await sql<{ open: number }[]>`SELECT count(*)::int AS open FROM game.reports WHERE status = 'OPEN'`;
  const [rel] = await sql<{ release_id: string | null; updated_at: Date | null }[]>`
    SELECT release_id, updated_at FROM content.active_release LIMIT 1`;
  const done = (d: number, n: number) => (n > 0 ? `${d} / ${n} 局完成` : '近 7 天沒有開局');
  return [
    kpi(
      'gameplay',
      1,
      'gameplay.classic_runs_7d',
      '經典模式（近 7 天開局）',
      s!.classic,
      '局',
      'EXACT',
      `${s!.classic_players} 位玩家`,
    ),
    kpi(
      'gameplay',
      2,
      'gameplay.classic_completion_7d',
      '經典模式完成率',
      pct(s!.classic_done, s!.classic),
      '%',
      s!.classic ? 'EXACT' : 'NO_DATA',
      done(s!.classic_done, s!.classic),
    ),
    kpi(
      'gameplay',
      3,
      'gameplay.topic_runs_7d',
      '主題挑戰（近 7 天開局）',
      s!.topic,
      '局',
      'EXACT',
      `${s!.topic_players} 位玩家`,
    ),
    kpi(
      'gameplay',
      4,
      'gameplay.topic_completion_7d',
      '主題挑戰完成率',
      pct(s!.topic_done, s!.topic),
      '%',
      s!.topic ? 'EXACT' : 'NO_DATA',
      done(s!.topic_done, s!.topic),
    ),
    kpi('gameplay', 5, 'gameplay.ranked_7d', '排位賽（近 7 天完成）', m!.ranked, '場', 'EXACT', ''),
    kpi('gameplay', 6, 'gameplay.rooms_7d', '好友房（近 7 天完成）', m!.rooms, '場', 'EXACT', ''),
    cs!.matches < 0
      ? kpi('gameplay', 7, 'gameplay.survival_7d', '逛三園（近 7 天）', null, '場', 'NO_DATA', '需要資料庫更新 0041')
      : kpi(
          'gameplay',
          7,
          'gameplay.survival_7d',
          '逛三園（近 7 天）',
          cs!.matches,
          '場',
          'EXACT',
          `${cs!.players} 位玩家`,
        ),
    kpi('gameplay', 8, 'gameplay.aborted_7d', '中止或無效的對戰（近 7 天）', m!.aborted, '場', 'EXACT', '排位與好友房'),
    kpi(
      'gameplay',
      9,
      'gameplay.candidates_pending',
      '逛三園候選答案待審',
      c!.pending + c!.review,
      '筆',
      'EXACT',
      `待審 ${c!.pending}，需人工判斷 ${c!.review}；不會自動發布`,
    ),
    kpi('gameplay', 10, 'gameplay.reports_open', '未處理的檢舉', rep!.open, '筆', 'EXACT', ''),
    kpi(
      'gameplay',
      11,
      'gameplay.active_release',
      '目前上線的內容版本',
      null,
      '',
      rel?.release_id ? 'EXACT' : 'NO_DATA',
      rel?.release_id
        ? `${rel.release_id}${rel.updated_at ? `（${rel.updated_at.toISOString().slice(0, 16)} UTC 起）` : ''}`
        : '尚未發布',
    ),
  ];
}

async function economyFigures(sql: AnySql, now: number): Promise<Kpi[]> {
  if (!(await economyDailyAvailable(sql)))
    return [
      kpi('economy', 1, 'economy.unavailable', '經濟統計', null, '', 'NO_DATA', '需要資料庫更新 0054 才會開始統計'),
    ];
  const today = dayKey(now);
  const from = addDays(today, -29);
  const rows = await sql<
    { currency: EconomyDay['currency']; source_type: string; credited: string; debited: string; entries: number }[]
  >`
    SELECT currency, source_type, sum(credited)::text AS credited, sum(debited)::text AS debited, sum(entries)::int AS entries
    FROM analytics.economy_daily WHERE day >= ${from}::date GROUP BY currency, source_type`;
  const [st] = await sql<{ cursor_at: Date | null }[]>`
    SELECT cursor_at FROM analytics.job_state WHERE name = 'economy_daily'`;
  // the fold starts from the first ledger row, so the window is complete once it has caught up
  const status: MetricStatus = st?.cursor_at ? 'EXACT' : 'NO_DATA';
  const note = st?.cursor_at
    ? `近 30 天（${from} 起），統計到 ${new Date(st.cursor_at.getTime() - ECONOMY_SETTLE_MS).toISOString().slice(0, 16)} UTC`
    : '統計工作尚未執行';
  const out: Kpi[] = [];
  let sort = 1;
  for (const cur of ['coins', 'gems', 'credits'] as const) {
    const mine = rows.filter((r) => r.currency === cur);
    const cr = mine.reduce((t, r) => t + Number(r.credited), 0);
    const db = mine.reduce((t, r) => t + Number(r.debited), 0);
    out.push(
      kpi(
        'economy',
        sort++,
        `economy.${cur}.credited_30d`,
        `${CURRENCY_LABEL[cur]}發出（近 30 天）`,
        cr,
        CURRENCY_LABEL[cur],
        status,
        note,
      ),
    );
    out.push(
      kpi(
        'economy',
        sort++,
        `economy.${cur}.debited_30d`,
        `${CURRENCY_LABEL[cur]}消耗（近 30 天）`,
        db,
        CURRENCY_LABEL[cur],
        status,
        note,
      ),
    );
  }
  const entries = (src: string) => rows.filter((r) => r.source_type === src).reduce((t, r) => t + r.entries, 0);
  const gems = (src: string) =>
    rows.filter((r) => r.source_type === src && r.currency === 'gems').reduce((t, r) => t + Number(r.credited), 0);
  out.push(
    kpi(
      'economy',
      20,
      'economy.shop_orders_30d',
      '商城購買（近 30 天）',
      entries('SHOP_PURCHASE'),
      '筆',
      status,
      '每筆扣款算一次',
    ),
  );
  out.push(
    kpi(
      'economy',
      21,
      'economy.mail_claims_30d',
      '信件獎勵領取（近 30 天）',
      entries('MAIL_REWARD'),
      '筆',
      status,
      '每種資源各算一筆',
    ),
  );
  out.push(
    kpi(
      'economy',
      22,
      'economy.redeem_30d',
      '兌換碼兌換（近 30 天）',
      entries('REDEEM'),
      '筆',
      status,
      '每種資源各算一筆',
    ),
  );
  out.push(
    kpi(
      'economy',
      23,
      'economy.gem_compensation_30d',
      '後台補償發出的汪鑽（近 30 天）',
      gems('COMPENSATION'),
      '汪鑽',
      status,
      '',
    ),
  );
  out.push(
    kpi(
      'economy',
      24,
      'economy.iap_gems_30d',
      '內購發出的汪鑽（近 30 天）',
      gems('IAP') + gems('IAP_BUNDLE'),
      '汪鑽',
      status,
      '只計已驗證的商店交易',
    ),
  );
  const chests = await sql<{ name: string; opens: number; hits: number; duplicates: number; expected: number }[]>`
 SELECT breakdown->'tier'->>'name' AS name,count(*)::int AS opens,
 count(breakdown->'drop'->>'itemId')::int AS hits,
 count(*) FILTER(WHERE breakdown->'drop'->>'coins' IS NOT NULL AND breakdown->'drop'->>'itemId' IS NULL)::int AS duplicates,
 round(avg((SELECT sum(x::int) FROM jsonb_array_elements_text(breakdown->'tier'->'rates') x)))::int AS expected
 FROM economy.chest_awards WHERE day_key>=${from} AND breakdown ? 'tier' GROUP BY 1 ORDER BY 1`;
  for (const [i, c] of chests.entries())
    out.push(
      kpi(
        'economy',
        50 + i,
        'economy.chest.' + i,
        c.name + '寶箱',
        c.opens,
        '次',
        'EXACT',
        `近 30 天・外觀 ${c.hits}、重複 ${c.duplicates}。含重複命中率 ${(((c.hits + c.duplicates) * 100) / c.opens).toFixed(2)}%，設定 ${c.expected / 100}%`,
      ),
    );
  // one row per source, for the "by source" list
  for (const r of rows.sort((a, b) => Number(b.credited) + Number(b.debited) - Number(a.credited) - Number(a.debited)))
    out.push(
      kpi(
        'economy',
        100 + out.length,
        `economy.source.${r.currency}.${r.source_type}`,
        `${SOURCE_LABELS[r.source_type] ?? r.source_type}｜${CURRENCY_LABEL[r.currency]}`,
        Number(r.credited) - Number(r.debited),
        CURRENCY_LABEL[r.currency],
        status,
        `發出 ${r.credited}，消耗 ${r.debited}，${r.entries} 筆`,
      ),
    );
  return out;
}

async function healthFigures(sql: AnySql, now: number, deployMode: string): Promise<Kpi[]> {
  const out: Kpi[] = [];
  const jobs = await sql<
    {
      name: string;
      last_status: string | null;
      last_finished_at: Date | null;
      consecutive_failures: number;
      last_error: string | null;
    }[]
  >`
    SELECT name, last_status, last_finished_at, consecutive_failures, last_error FROM ops.job_runs ORDER BY name`;
  const failing = jobs.filter((j) => j.consecutive_failures > 0);
  out.push(
    kpi(
      'health',
      1,
      'health.jobs_failing',
      '連續失敗的排程工作',
      failing.length,
      '個',
      'EXACT',
      failing.map((j) => j.name).join('、') || '全部正常',
    ),
  );
  const [del] = await sql<{ pending: number; oldest: Date | null }[]>`
    SELECT count(*)::int AS pending, min(requested_at) AS oldest FROM ops.account_deletion_jobs WHERE status = 'PENDING'`;
  out.push(
    kpi(
      'health',
      2,
      'health.deletions_pending',
      '等待中的帳號刪除',
      del!.pending,
      '件',
      'EXACT',
      del!.oldest ? `最早一件於 ${del!.oldest.toISOString().slice(0, 16)} UTC 提出` : '沒有等待中的刪除',
    ),
  );
  const [rt] = (await tableExists(sql, 'ops.account_deletion_realtime_outbox'))
    ? await sql<{ queued: number; oldest: Date | null }[]>`
        SELECT count(*)::int AS queued, min(queued_at) AS oldest FROM ops.account_deletion_realtime_outbox`
    : [{ queued: -1, oldest: null }];
  out.push(
    rt!.queued < 0
      ? kpi(
          'health',
          3,
          'health.realtime_outbox',
          '待通知即時伺服器的刪除',
          null,
          '件',
          'NO_DATA',
          '需要資料庫更新 0044',
        )
      : kpi(
          'health',
          3,
          'health.realtime_outbox',
          '待通知即時伺服器的刪除',
          rt!.queued,
          '件',
          'EXACT',
          rt!.oldest ? `最早 ${rt!.oldest.toISOString().slice(0, 16)} UTC` : '',
        ),
  );
  const [adm] = await sql<{ pending: number; awaiting: number }[]>`
    SELECT count(*) FILTER (WHERE status = 'PENDING')::int AS pending,
           count(*) FILTER (WHERE status = 'AWAITING_CONFIRMATION')::int AS awaiting
    FROM ops.admin_action_requests WHERE status IN ('PENDING', 'AWAITING_CONFIRMATION')`;
  out.push(
    kpi(
      'health',
      4,
      'health.admin_requests_open',
      '等待處理的後台操作',
      adm!.pending + adm!.awaiting,
      '件',
      'EXACT',
      `待審 ${adm!.pending}，等你確認 ${adm!.awaiting}`,
    ),
  );
  const [sup] = (await supportRequestsPresent(sql))
    ? await sql<{ open: number }[]>`
        SELECT count(*)::int AS open FROM ops.support_requests WHERE status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED')`
    : [{ open: -1 }];
  out.push(
    sup!.open < 0
      ? kpi('health', 5, 'health.support_open', '未結案的客服單', null, '件', 'NO_DATA', '客服單已移除')
      : kpi('health', 5, 'health.support_open', '未結案的客服單', sup!.open, '件', 'EXACT', ''),
  );
  if (await v8OperationsAvailable(sql)) {
    const [mode] = await sql<
      { mode: string; changed_at: Date }[]
    >`SELECT mode, changed_at FROM ops.operating_mode WHERE singleton`;
    const m = mode?.mode ?? deployMode;
    out.push(
      kpi(
        'health',
        6,
        'health.operating_mode',
        '營運模式',
        null,
        '',
        'EXACT',
        `${m === 'SINGLE_OWNER' ? '單人營運' : '多人審批'}（${mode ? `後台設定，${mode.changed_at.toISOString().slice(0, 16)} UTC` : '部署預設'}）`,
      ),
    );
  } else
    out.push(
      kpi(
        'health',
        6,
        'health.operating_mode',
        '營運模式',
        null,
        '',
        'EXACT',
        `${deployMode === 'SINGLE_OWNER' ? '單人營運' : '多人審批'}（部署預設；後台切換需要資料庫更新 0053）`,
      ),
    );
  for (const [i, j] of jobs.entries())
    out.push(
      kpi(
        'health',
        100 + i,
        `health.job.${j.name}`,
        `排程：${j.name}`,
        j.consecutive_failures,
        '次連續失敗',
        'EXACT',
        `${j.last_status ?? '尚未執行'}${j.last_finished_at ? `，${j.last_finished_at.toISOString().slice(0, 16)} UTC` : ''}${j.last_error ? `：${j.last_error.slice(0, 120)}` : ''}`,
      ),
    );
  return out;
}

/** Every dashboard figure, for the CMS projection. */
export async function dashboardFigures(sql: AnySql, now: number, deployMode: string) {
  return {
    generatedAt: new Date(now).toISOString(),
    kpis: [
      ...(await playerFigures(sql, now)),
      ...(await gameplayFigures(sql, now)),
      ...(await economyFigures(sql, now)),
      ...(await healthFigures(sql, now, deployMode)),
    ],
    economy: await economySeries(sql, now, 90),
  };
}
