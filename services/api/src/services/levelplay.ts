import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { AnySql, TxSql } from '@ka/db';
import { ApiError, type AdPlacement } from '@ka/shared';
import { z } from 'zod';
import { verifyLockedSession } from './ads';

// Different signed reward counts distinguish placements. They never determine wallet amounts.
const codes: Record<AdPlacement, string> = {
  reviveClassic: '1',
  sparksRecharge: '2',
  resultCoinsDouble: '3',
  shopDailyGems: '4',
  shopFreeCoins: '5',
};
const settings = z
  .array(
    z.strictObject({
      appKey: z.string().regex(/^[a-zA-Z0-9]{5,64}$/),
      unit: z.string().regex(/^[a-zA-Z0-9]{5,64}$/),
      privateKey: z.string().min(16).max(256),
    }),
  )
  .min(1)
  .max(2);
export type LevelPlayApp = z.infer<typeof settings>[number];
export function readLevelPlay(raw?: string): LevelPlayApp[] {
  if (!raw) return [];
  try {
    const apps = settings.parse(JSON.parse(raw));
    if (
      new Set(apps.map((a) => a.appKey)).size === apps.length &&
      new Set(apps.map((a) => a.privateKey)).size === apps.length
    )
      return apps;
  } catch {
    /* Do not expose credential values in validation errors. */
  }
  return [];
}
// The Worker uses a new SQL client per request. Embed this in the daily status read to avoid an extra round trip.
export function levelPlaySchemaCheck(sql: AnySql) {
  return sql`EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('economy.ad_sessions') AND conname='ad_sessions_reward_provider_check')`;
}
export async function levelPlayReady(sql: AnySql) {
  const [row] = await sql`SELECT ${levelPlaySchemaCheck(sql)} AS ready`;
  return row?.ready === true;
}
export function adAlias(app: LevelPlayApp, user: string) {
  return createHmac('sha256', app.privateKey)
    .update('quizman-levelplay:' + app.appKey + ':' + user)
    .digest('hex')
    .slice(0, 32);
}
// LevelPlay sends UTC calendar minutes. Keep the original text for signature verification.
function receiptTime(raw: string) {
  if (raw.length !== 12) return Number(raw) * (raw.length === 10 ? 1000 : 1);
  const iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10)}:00.000Z`;
  const time = Date.parse(iso);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== iso)
    throw new ApiError('SIGNATURE_INVALID', 'invalid LevelPlay callback');
  return time;
}

export function authenticateLevelPlay(query: URLSearchParams, apps: LevelPlayApp[]) {
  const deny = () => new ApiError('SIGNATURE_INVALID', 'invalid LevelPlay callback');
  const field = (key: string, pattern: RegExp) => {
    const values = query.getAll(key);
    if (values.length !== 1 || !pattern.test(values[0]!)) throw deny();
    return values[0]!;
  };
  const key = field('app', /^[A-Za-z0-9]{5,64}$/);
  const app = apps.find((a) => a.appKey === key);
  if (!app) throw deny();
  const timestamp = field('timestamp', /^\d{10}(?:\d{2,3})?$/);
  const time = receiptTime(timestamp);
  const event = field('event', /^[A-Za-z0-9_-]{1,128}$/);
  const alias = field('uid', /^[a-f0-9]{32}$/);
  const reward = field('amount', /^[1-5]$/);
  const sig = field('signature', /^[a-fA-F0-9]{32}$/);
  // Vendor-defined receipt format. No optional callback fields authorize a credit.
  const digest = createHash('md5')
    .update(timestamp + event + alias + reward + app.privateKey)
    .digest();
  if (!timingSafeEqual(digest, Buffer.from(sig, 'hex'))) throw deny();
  // A dashboard verification request has no SDK-generated dynamic ID. Never touch game data.
  if (alias === '0'.repeat(32) && !query.has('dynamicUserId')) return { probe: true as const, event };
  const session = field('dynamicUserId', /^[a-f0-9]{32}$/).replace(
    /^(........)(....)(....)(....)(............)$/,
    '$1-$2-$3-$4-$5',
  );
  return {
    probe: false as const,
    app,
    alias,
    event,
    reward,
    session,
    placement: field('placement', /^[A-Za-z]{1,40}$/),
    time,
    minutePrecision: timestamp.length === 12,
  };
}
export async function recordLevelPlay(
  tx: TxSql,
  receipt: Extract<ReturnType<typeof authenticateLevelPlay>, { probe: false }>,
  now: number,
) {
  const { session, event, app, alias, reward, placement, time } = receipt;
  const [row] = await tx<
    (Parameters<typeof verifyLockedSession>[1] & {
      user_id: string;
      placement: AdPlacement;
      created_at: Date;
      provider_tx_id: string | null;
      app_key: string;
    })[]
  >`
 SELECT session_id, status, expires_at, user_id, placement, created_at, provider_tx_id, context->>'lpApp' AS app_key
 FROM economy.ad_sessions WHERE session_id=${session} AND provider='levelplay' AND method='AD' FOR UPDATE`;
  const tid = 'lp:' + app.appKey + ':' + event;
  if (
    !row ||
    row.app_key !== app.appKey ||
    adAlias(app, row.user_id) !== alias ||
    row.placement !== placement ||
    codes[row.placement] !== reward ||
    // A minute-resolution receipt can describe any instant within its signed UTC minute.
    time + (receipt.minutePrecision ? 59999 : 0) < row.created_at.getTime() - 2000 ||
    time > now + 120000 ||
    (row.provider_tx_id && row.provider_tx_id !== tid)
  )
    throw new ApiError('FORBIDDEN', 'unmatched LevelPlay event');
  try {
    return await verifyLockedSession(tx, row, tid, now);
  } catch (e) {
    if ((e as { code?: string })?.code === '23505') throw new ApiError('FORBIDDEN', 'already used LevelPlay event');
    throw e;
  }
}
