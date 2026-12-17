// Custom redemption campaigns in the CMS (ADR 0027, docs/REDEMPTION.md).
//
// The CMS never stores a raw code. A PUBLIC campaign's code is typed into the non-stored `public_code` field; the
// item filter takes it out of the payload before Directus saves the row (so it never reaches revisions or activity)
// and forwards it once to the signed /internal/redeem/drafts route, which keeps only a keyed digest. Single-use codes
// for a GENERATED campaign come from a custom route that streams them to the requesting staff member as a CSV
// download with no-store: nothing is written to Directus files, items, logs or activity.
// Activation, pause, resume and cancel are admin actions (ops_admin_requests: redeem_*), never fields here.
import { rewardItems } from './mail.js';
import { signRequest } from './manifest.js';

export const REDEEM_COLLECTION = 'ka_redeem_campaigns';
const CMS = '/quizman/redeem/campaigns';
const API = '/internal/redeem';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid = (v) => typeof v === 'string' && UUID.test(v);
const MAX_BATCH = 10_000;

/** Fields the API may echo back into the item; everything else the editor owns. */
export const API_FIELDS = ['api_status', 'api_revision', 'api_result', 'api_stats', 'api_report'];

const num = (v, d = 0) => (v === null || v === undefined || v === '' ? d : Number(v));
const nullableNum = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const iso = (v) => (v ? new Date(v).toISOString() : null);

/**
 * One zh-TW line for the campaign list and the 「獎勵活動」 dashboard, from the API's usage and abuse figures
 * (campaignStats). Locked players are counted across all campaigns: a failed guess cannot name the campaign it aimed at.
 */
export function redeemReportSummary(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const n = (v) => (Number.isFinite(v) ? v : null);
  const parts = [];
  if (n(stats.redeemed) !== null)
    parts.push(
      `已兌換 ${stats.redeemed} 次${n(stats.players) !== null ? `（${stats.players} 人）` : ''}` +
        (n(stats.totalLimit) !== null ? `／上限 ${stats.totalLimit}` : ''),
    );
  if (n(stats.lastHour) !== null) parts.push(`最近一小時 ${stats.lastHour} 次`);
  if (n(stats.coinsIssued) !== null || n(stats.creditsIssued) !== null)
    parts.push(`已發 ${stats.coinsIssued ?? 0} 金幣／${stats.creditsIssued ?? 0} 靈感`);
  if (n(stats.coinsLeft) !== null && (stats.coinsIssued > 0 || stats.coinsLeft > 0))
    parts.push(`金幣預算剩 ${stats.coinsLeft}`);
  if (n(stats.creditsLeft) !== null && (stats.creditsIssued > 0 || stats.creditsLeft > 0))
    parts.push(`靈感預算剩 ${stats.creditsLeft}`);
  if (n(stats.gemsIssued) !== null && (stats.gemsIssued > 0 || stats.gemsLeft > 0))
    parts.push(`已發 ${stats.gemsIssued} 汪鑽・汪鑽預算剩 ${stats.gemsLeft}`);
  if (n(stats.codes) !== null && stats.codeType === 'GENERATED')
    parts.push(`代碼 ${stats.codes} 組（停用 ${stats.disabledCodes ?? 0}）`);
  if (n(stats.lockedPlayers24h) !== null && stats.lockedPlayers24h > 0)
    parts.push(`注意：24 小時內 ${stats.lockedPlayers24h} 位玩家因猜錯太多次被暫時鎖定（全部活動合計）`);
  return parts.join('・');
}

/** The draft the API validates (RedeemDraftZ). `row` is the merged item; publicCode only when the editor typed one. */
export function draftFromRow(row, staffId, publicCode) {
  const d = {
    campaignId: row.id,
    codeType: row.code_type,
    purpose: row.purpose,
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    coins: num(row.coins),
    credits: num(row.credits),
    startsAt: iso(row.starts_at),
    endsAt: iso(row.ends_at),
    totalLimit: nullableNum(row.total_limit),
    perPlayerLimit: num(row.per_player_limit, 1),
    newPlayerMaxAgeDays: nullableNum(row.new_player_max_age_days),
    minAccountAgeHours: num(row.min_account_age_hours),
    budgetCoins: num(row.budget_coins),
    budgetCredits: num(row.budget_credits),
    editedBy: staffId,
  };
  if (typeof publicCode === 'string' && publicCode.trim() !== '') d.publicCode = publicCode;
  const items = rewardItems(row.reward_items);
  if (items.length) d.items = items;
  // V8 汪鑽 (API migration 0053): only sent when used, so a campaign without gems reads exactly as before
  if (num(row.gems) > 0) d.gems = num(row.gems);
  if (num(row.budget_gems) > 0) d.budgetGems = num(row.budget_gems);
  return d;
}

/**
 * Remove the secret and every API-owned field from an editor payload. Returns the cleaned payload and the code (or
 * undefined). Editors can never write api_* fields, so a forged status cannot reach the review screen.
 */
export function splitPayload(payload) {
  const clean = { ...payload };
  const code = clean.public_code;
  delete clean.public_code;
  for (const f of API_FIELDS) delete clean[f];
  return { clean, publicCode: typeof code === 'string' ? code : undefined };
}

/** Plain-text reason for the editor; never repeats the submitted code. */
export function refusalText(error) {
  const msg = typeof error?.message === 'string' ? error.message : 'the API refused the draft';
  return `兌換碼活動沒有存檔：${msg.slice(0, 300)}`;
}

/** One code per line with a header; RFC 4180 needs no quoting for [A-Z0-9]. */
export function codesCsv(out) {
  const codes = Array.isArray(out?.codes) ? out.codes.filter((c) => /^[A-Z0-9]{8,32}$/.test(c)) : [];
  return ['code', ...codes].join('\r\n') + '\r\n';
}

function error(res, status, code, message) {
  return res.status(status).json({ errors: [{ message, extensions: { code } }] });
}

/**
 * Custom routes for code batches and stats. Directus has already authenticated the request; the API authorizes the
 * linked staff id's role (OPS/OWNER for batches) on every call, so a CMS role alone grants nothing.
 */
export function mountRedemption(app, { readStaff, env, request = fetch, now = Date.now }) {
  async function call(method, path, body) {
    const text = body === undefined ? '' : JSON.stringify(body);
    const ts = now();
    const response = await request(`${String(env.KA_API_URL).replace(/[/]+$/, '')}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-KA-Timestamp': String(ts),
        'X-KA-Signature': signRequest(env.KA_PUBLISH_SIGNING_SECRET, method, path, text, ts),
      },
      body: method === 'GET' ? undefined : text,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    const json = await response.json().catch(() => null);
    return { ok: response.ok && !json?.error, status: response.status, data: json?.data, error: json?.error };
  }

  async function guard(req, res) {
    res.set('Cache-Control', 'private, no-store');
    const user = req.accountability?.user;
    if (!uuid(user)) return error(res, 401, 'AUTH_REQUIRED', 'Sign in to Directus.');
    if (req.get('Origin')) {
      try {
        if (req.get('Origin') !== new URL(env.PUBLIC_URL).origin)
          return error(res, 403, 'FORBIDDEN', 'Redemption tools require the CMS origin.');
      } catch {
        return error(res, 403, 'FORBIDDEN', 'Redemption tools require the CMS origin.');
      }
    }
    if (!uuid(req.params.campaignId)) return error(res, 400, 'INVALID_INPUT', 'Invalid campaign id.');
    if (!env.KA_API_URL || !env.KA_PUBLISH_SIGNING_SECRET)
      return error(res, 503, 'REDEEM_UNAVAILABLE', 'Redemption tools are unavailable.');
    const staff = await readStaff(user).catch(() => null);
    if (staff?.status !== 'active' || !uuid(staff.ka_staff_id))
      return error(res, 403, 'FORBIDDEN', 'An active linked staff account is required.');
    return staff.ka_staff_id;
  }

  const upstreamError = (res, r) => {
    const status = [400, 403, 404, 409].includes(r.status) ? r.status : 503;
    return error(res, status, r.error?.code ?? 'REDEEM_UNAVAILABLE', String(r.error?.message ?? 'Request failed.'));
  };

  app.post(`${CMS}/:campaignId/codes`, async (req, res) => {
    const staffId = await guard(req, res);
    if (typeof staffId !== 'string') return;
    const count = req.body?.count;
    if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH)
      return error(res, 400, 'INVALID_INPUT', `count must be 1–${MAX_BATCH}.`);
    try {
      const r = await call('POST', `${API}/campaigns/${req.params.campaignId}/codes`, { count, requestedBy: staffId });
      if (!r.ok) return upstreamError(res, r);
      // The only copy of these codes: streamed to this staff member, stored nowhere.
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="redeem-${r.data.batchId}.csv"`);
      return res.status(200).send(codesCsv(r.data));
    } catch {
      // A lost response may still have created the batch: disable it by batch id from the stats, never retry blindly.
      return error(res, 503, 'REDEEM_UNAVAILABLE', 'No codes received. Check the campaign stats before retrying.');
    }
  });

  app.post(`${CMS}/:campaignId/batches/:batchId/disable`, async (req, res) => {
    const staffId = await guard(req, res);
    if (typeof staffId !== 'string') return;
    if (!uuid(req.params.batchId)) return error(res, 400, 'INVALID_INPUT', 'Invalid batch id.');
    try {
      const r = await call('POST', `${API}/campaigns/${req.params.campaignId}/batches/${req.params.batchId}/disable`, {
        requestedBy: staffId,
      });
      return r.ok ? res.json({ data: r.data }) : upstreamError(res, r);
    } catch {
      return error(res, 503, 'REDEEM_UNAVAILABLE', 'Redemption tools are unavailable.');
    }
  });

  app.post(`${CMS}/:campaignId/stats`, async (req, res) => {
    const staffId = await guard(req, res);
    if (typeof staffId !== 'string') return;
    try {
      const r = await call('GET', `${API}/campaigns/${req.params.campaignId}`);
      return r.ok ? res.json({ data: r.data }) : upstreamError(res, r);
    } catch {
      return error(res, 503, 'REDEEM_UNAVAILABLE', 'Redemption tools are unavailable.');
    }
  });
}
