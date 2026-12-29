/**
 * Rewarded ads (2026Q4 economy rework, docs/ADS_AND_IAP_INTEGRATION_STATUS.md).
 *
 * Rewarded only: five placements, each a player's own choice for a reward. There is no banner, interstitial,
 * app-open or mid-question ad anywhere, and the database CHECK on economy.ad_sessions.placement holds that line.
 *
 * Flow: the app asks for a session (placement + optional context) → the ad is shown → the session becomes VERIFIED
 * (AdMob or LevelPlay server-side verification callback, the mock provider outside production, or at once for a club-pass ad-free
 * ticket) → the app claims it and the server pays the reward under a unique ledger source. The client never sends an
 * amount: every reward comes from the pinned config. Daily limits and the free-coins cooldown are checked when the
 * session starts and again, atomically, when it is claimed.
 *
 * AdMob requires explicitly assigned units for each platform and placement. With `shop.ads.provider = 'none'`
 * every placement reports unavailable and the app shows no ad button; club-pass tickets still work.
 */
import type { AnySql, TxSql } from '@ka/db';
import { ApiError, dayKey, type AdPlacement, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { readCounter, takeWithinCap } from './counters';
import { grantCredits, policyFrom } from './credits';
import { activePass } from './club';
import type { LiveOpsDay } from './liveops-day';

import { credit, ensureWallets } from './wallet';
import { recordMissionEvent } from './missions';

export type AdMethod = 'AD' | 'TICKET';
type Status = 'ISSUED' | 'VERIFIED' | 'CLAIMED' | 'EXPIRED';

interface SessionRow {
  session_id: string;
  user_id: string;
  placement: AdPlacement;
  method: AdMethod;
  provider: 'mock' | 'admob' | 'levelplay' | 'ticket';
  status: Status;
  context: Record<string, unknown>;
  day_key: string;
  reward: Record<string, unknown> | null;
  expires_at: Date;
  claimed_at: Date | null;
}

/** 汪鑽 (the paid currency) from an ad needs a linked account; guests still get 靈感 and 柯基幣 like everyone else. */
const REGISTERED_ONLY: readonly AdPlacement[] = ['shopDailyGems'];
const counterFor = (p: AdPlacement) => `ad:${p}`;
const TICKET_COUNTER = 'ad:ticket';

function perDay(cfg: GameConfig, p: AdPlacement): number {
  return cfg.shop.ads.placements[p].perDay;
}

/** What one claim of this placement pays, from config (display; the claim recomputes). */
export function rewardPreview(cfg: GameConfig, p: AdPlacement) {
  const a = cfg.shop.ads.placements;
  switch (p) {
    case 'reviveClassic':
      return { lives: cfg.classic.revive.ad.restoredLives };
    case 'sparksRecharge':
      return { credits: a.sparksRecharge.credits };
    case 'resultCoinsDouble':
      return { coinsMultiplier: 2, maxBonus: a.resultCoinsDouble.maxBonus };
    case 'shopDailyGems':
      return { gems: a.shopDailyGems.gems };
    case 'shopFreeCoins':
      return { coins: a.shopFreeCoins.coins };
  }
}

async function lastClaimAt(sql: AnySql, userId: string, p: AdPlacement): Promise<number | null> {
  const [r] = await sql<{ at: Date | null }[]>`
    SELECT max(claimed_at) AS at FROM economy.ad_sessions WHERE user_id = ${userId} AND placement = ${p} AND status = 'CLAIMED'`;
  return r?.at ? r.at.getTime() : null;
}

export interface PlacementStatus {
  placement: AdPlacement;
  /** an ad can be watched now (provider wired, flag on, under the daily limit, not cooling down) */
  available: boolean;
  /** a club-pass ad-free ticket can be used instead of the ad */
  ticketAvailable: boolean;
  reason: 'OK' | 'FLAG_OFF' | 'NO_PROVIDER' | 'DAILY_LIMIT' | 'COOLDOWN' | 'GUEST';
  usedToday: number;
  perDay: number;
  nextAvailableAt: string | null;
  reward: ReturnType<typeof rewardPreview>;
}

/** Status of every placement for the player, for the app's buttons. */
export function adStatus(today: LiveOpsDay, cfg: GameConfig, isGuest: boolean, now: number) {
  const pass = cfg.flags.clubPass ? today.pass : null;
  const ticketsPerDay = pass ? cfg.shop.clubPass.adFreeTicketsPerDay : 0;
  const ticketsUsed = pass ? (today.counters.get(TICKET_COUNTER) ?? 0) : 0;
  const placements: PlacementStatus[] = [];
  for (const p of Object.keys(cfg.shop.ads.placements) as AdPlacement[]) {
    const used = today.counters.get(counterFor(p)) ?? 0;
    const limit = perDay(cfg, p);
    let reason: PlacementStatus['reason'] = 'OK';
    let nextAt: number | null = null;
    if (!cfg.flags.rewardedAds) reason = 'FLAG_OFF';
    else if (isGuest && REGISTERED_ONLY.includes(p)) reason = 'GUEST';
    else if (used >= limit) reason = 'DAILY_LIMIT';
    else if (p === 'shopFreeCoins') {
      const last = today.freeCoinsAt;
      if (last !== null && last + cfg.shop.ads.placements.shopFreeCoins.cooldownMs > now) {
        reason = 'COOLDOWN';
        nextAt = last + cfg.shop.ads.placements.shopFreeCoins.cooldownMs;
      }
    }
    const open = reason === 'OK';
    placements.push({
      placement: p,
      available: open && cfg.shop.ads.provider !== 'none',
      ticketAvailable: open && ticketsUsed < ticketsPerDay,
      reason: open && cfg.shop.ads.provider === 'none' ? 'NO_PROVIDER' : reason,
      usedToday: used,
      perDay: limit,
      nextAvailableAt: nextAt ? new Date(nextAt).toISOString() : null,
      reward: rewardPreview(cfg, p),
    });
  }
  return {
    provider: cfg.shop.ads.provider,
    adFreeTickets: pass ? { perDay: ticketsPerDay, usedToday: ticketsUsed } : null,
    placements,
  };
}

const ContextShape: Record<AdPlacement, (c: Record<string, unknown>) => Record<string, unknown>> = {
  reviveClassic: (c) => ({ runId: String(c.runId ?? '') }),
  sparksRecharge: () => ({}),
  resultCoinsDouble: (c) => ({ kind: c.kind === 'match' ? 'match' : 'run', id: String(c.id ?? '') }),
  shopDailyGems: () => ({}),
  shopFreeCoins: () => ({}),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Start a session. Checks flag, provider, guest rule, daily limit and cooldown; a ticket is checked too. */
export async function startAdSession(
  tx: TxSql,
  cfg: GameConfig,
  user: { userId: string; isGuest: boolean },
  req: { lpApp?: string; placement: AdPlacement; useTicket?: boolean; context?: Record<string, unknown> },
  now: number,
) {
  if (!cfg.flags.rewardedAds) throw new ApiError('MODE_DISABLED', 'rewarded ads are off');
  const p = req.placement;
  if (user.isGuest && REGISTERED_ONLY.includes(p))
    throw new ApiError('GUEST_NOT_ALLOWED', 'link Google, Facebook or Apple to get this reward');
  const context = ContextShape[p](req.context ?? {});
  if (p === 'reviveClassic' && !UUID.test(String(context.runId)))
    throw new ApiError('VALIDATION_FAILED', 'runId required');
  if (p === 'resultCoinsDouble' && !UUID.test(String(context.id)))
    throw new ApiError('VALIDATION_FAILED', 'result id required');
  const day = dayKey(now, cfg.global.rewardTimezone);
  if ((await readCounter(tx, user.userId, day, counterFor(p))) >= perDay(cfg, p))
    throw new ApiError('DAILY_LIMIT', 'daily limit reached for this reward');
  if (p === 'shopFreeCoins') {
    const last = await lastClaimAt(tx, user.userId, p);
    const wait = cfg.shop.ads.placements.shopFreeCoins.cooldownMs;
    if (last !== null && last + wait > now)
      throw new ApiError('COOLDOWN', 'free coins are cooling down', {
        nextAvailableAt: new Date(last + wait).toISOString(),
      });
  }
  let method: AdMethod = 'AD';
  let provider: SessionRow['provider'];
  if (req.useTicket) {
    const pass = cfg.flags.clubPass ? await activePass(tx, user.userId, now) : null;
    if (!pass) throw new ApiError('FORBIDDEN', 'ad-free tickets come with QuizMan 俱樂部月卡');
    if ((await readCounter(tx, user.userId, day, TICKET_COUNTER)) >= cfg.shop.clubPass.adFreeTicketsPerDay)
      throw new ApiError('DAILY_LIMIT', 'no ad-free tickets left today');
    method = 'TICKET';
    provider = 'ticket';
  } else {
    if (cfg.shop.ads.provider === 'none') throw new ApiError('FEATURE_UNAVAILABLE', 'no ad provider is set up yet');
    provider = cfg.shop.ads.provider;
    if (provider === 'levelplay') context.lpApp = req.lpApp;
  }
  // Check the result before showing an ad, then check it again inside the claim transaction.
  if (p === 'resultCoinsDouble')
    await doubleBonus(tx, user.userId, context as ResultContext, cfg.shop.ads.placements.resultCoinsDouble.maxBonus);
  if (p === 'reviveClassic') {
    const [offer] = await tx`
      SELECT 1 FROM game.solo_runs WHERE run_id = ${String(context.runId)} AND user_id = ${user.userId}
        AND mode = 'CLASSIC' AND state = 'REVIVE_OFFER' AND revive_deadline_at > ${new Date(now)}
        AND coalesce(engine_state->>'revivesUsed','0') = '0'
        AND coalesce(engine_state->>'adRevivesUsed','0') = '0'`;
    if (!offer) throw new ApiError('EXPIRED', 'no active ad revive offer');
  }
  const sessionId = newId();
  const verified = method === 'TICKET';
  await tx`
    INSERT INTO economy.ad_sessions (session_id, user_id, placement, method, provider, status, context, day_key, created_at, expires_at, verified_at)
    VALUES (${sessionId}, ${user.userId}, ${p}, ${method}, ${provider}, ${verified ? 'VERIFIED' : 'ISSUED'},
            ${tx.json(context as never)}, ${day}, ${new Date(now)}, ${new Date(now + cfg.shop.ads.sessionTtlMs)}, ${verified ? new Date(now) : null})`;
  return {
    sessionId,
    placement: p,
    method,
    provider,
    status: verified ? ('VERIFIED' as const) : ('ISSUED' as const),
    expiresAt: new Date(now + cfg.shop.ads.sessionTtlMs).toISOString(),
    reward: rewardPreview(cfg, p),
    // AdMob server-side verification sends this back as custom_data (see webhooks); unused for tickets and mock
    customData: sessionId,
  };
}

async function lockSession(tx: TxSql, sessionId: string, userId: string): Promise<SessionRow> {
  const [s] = await tx<SessionRow[]>`
    SELECT session_id, user_id, placement, method, provider, status, context, day_key, reward, expires_at, claimed_at
    FROM economy.ad_sessions WHERE session_id = ${sessionId} FOR UPDATE`;
  if (!s || s.user_id !== userId) throw new ApiError('NOT_FOUND', 'ad session not found');
  return s;
}

/** Mark a session watched. Called by the provider callback (AdMob or LevelPlay SSV) or by the mock provider outside production. */
export async function markVerified(
  tx: TxSql,
  sessionId: string,
  userId: string,
  providerTxId: string,
  now: number,
  provider: 'mock' | 'admob' | 'levelplay',
): Promise<'VERIFIED' | 'ALREADY' | 'EXPIRED'> {
  const s = await lockSession(tx, sessionId, userId);
  if (s.provider !== provider || !providerTxId) throw new ApiError('FORBIDDEN', 'wrong verification provider');
  return verifyLockedSession(tx, s, providerTxId, now);
}

// Only after the provider and event have been validated against this row under FOR UPDATE.
// Reuse the lock to avoid a second read of the same row on the callback's critical path.
export async function verifyLockedSession(
  tx: TxSql,
  s: Pick<SessionRow, 'session_id' | 'status' | 'expires_at'>,
  providerTxId: string,
  now: number,
): Promise<'VERIFIED' | 'ALREADY' | 'EXPIRED'> {
  const sessionId = s.session_id;
  if (s.status === 'VERIFIED' || s.status === 'CLAIMED') return 'ALREADY';
  if (s.status === 'EXPIRED') return 'EXPIRED';
  if (s.expires_at.getTime() <= now) {
    await tx`UPDATE economy.ad_sessions SET status = 'EXPIRED' WHERE session_id = ${sessionId} AND status = 'ISSUED'`;
    return 'EXPIRED';
  }
  await tx`UPDATE economy.ad_sessions SET status = 'VERIFIED', verified_at = ${new Date(now)}, provider_tx_id = ${providerTxId}
           WHERE session_id = ${sessionId}`;
  return 'VERIFIED';
}

/**
 * Take a verified session for its reward: counts the daily limit (and the ticket) atomically and marks it CLAIMED.
 * Returns null when it was already claimed (the stored reward is the answer then). Shared by claimAdSession and the
 * classic ad revive, which pays a life instead of currency.
 */
async function consumeLockedSession(
  tx: TxSql,
  cfg: GameConfig,
  s: SessionRow,
  now: number,
): Promise<SessionRow | null> {
  const { user_id: userId, session_id: sessionId, placement } = s;
  if (s.status === 'CLAIMED') return null;
  if (s.expires_at.getTime() <= now) throw new ApiError('EXPIRED', 'ad session expired');
  if (!cfg.flags.rewardedAds || (s.provider === 'mock' && cfg.shop.ads.provider !== 'mock'))
    throw new ApiError('MODE_DISABLED', 'reward provider disabled');
  if (s.status !== 'VERIFIED') {
    throw new ApiError('INVALID_STATE', 'the ad has not been confirmed yet');
  }
  if (s.method === 'TICKET' && (!cfg.flags.clubPass || !(await activePass(tx, userId, now))))
    throw new ApiError('FORBIDDEN', 'club pass no longer active');
  // the session's own day (retries after midnight count where it started)
  if ((await takeWithinCap(tx, userId, s.day_key, counterFor(placement), 1, perDay(cfg, placement))) !== 1)
    throw new ApiError('DAILY_LIMIT', 'daily limit reached for this reward');
  if (
    s.method === 'TICKET' &&
    (await takeWithinCap(tx, userId, s.day_key, TICKET_COUNTER, 1, cfg.shop.clubPass.adFreeTicketsPerDay)) !== 1
  )
    throw new ApiError('DAILY_LIMIT', 'no ad-free tickets left today');
  if (placement === 'shopFreeCoins') {
    const last = await lastClaimAt(tx, userId, placement);
    if (last !== null && last + cfg.shop.ads.placements.shopFreeCoins.cooldownMs > now)
      throw new ApiError('COOLDOWN', 'free coins are cooling down');
  }
  // operations-ready missions: a confirmed rewarded ad (or a club ad-free ticket used in its place) counts once
  await recordMissionEvent(tx, cfg, userId, `ad:${sessionId}`, { mode: null, increments: { rewardedAds: 1 } }, now);
  return s;
}

async function finishClaim(tx: TxSql, sessionId: string, reward: Record<string, unknown>, now: number) {
  await tx`UPDATE economy.ad_sessions SET status = 'CLAIMED', claimed_at = ${new Date(now)}, reward = ${tx.json(reward as never)}
           WHERE session_id = ${sessionId}`;
}

type ResultContext = { kind: 'run' | 'match'; id: string };
async function doubleBonus(tx: TxSql, userId: string, { kind, id }: ResultContext, cap: number) {
  const types = kind === 'run' ? ['CHECKPOINT', 'TOPIC_REPEAT', 'CLASSIC_LEVEL'] : ['MATCH_REWARD'];
  const [r] = await tx<{ total: string | null; doubled: boolean }[]>`
    SELECT EXISTS(SELECT 1 FROM economy.ledger
      WHERE source_type = 'AD_DOUBLE' AND source_id = ${kind + ':' + id} AND user_id = ${userId}) AS doubled,
      sum(CASE WHEN source_type='CHECKPOINT' THEN least(delta,coalesce(
        (SELECT raw FROM economy.chest_awards WHERE run_id=${id}::uuid AND checkpoint_index::text=component_id),delta))
        ELSE delta END)::text AS total
    FROM economy.ledger
    WHERE user_id = ${userId} AND currency = 'coins' AND delta > 0 AND source_type = ANY(${types}) AND source_id = ${id}`;
  if (r?.doubled) throw new ApiError('INVALID_STATE', 'this result was already doubled');
  const bonus = Math.min(Number(r?.total ?? 0), cap);
  if (bonus <= 0) throw new ApiError('INVALID_STATE', 'this result earned no coins to double');
  return bonus;
}

/** Claim a currency or 靈感 reward. Idempotent: claiming again returns the stored reward. */
export async function claimAdSession(tx: TxSql, cfg: GameConfig, userId: string, sessionId: string, now: number) {
  // Read the stored reward under the same lock as the claim. A concurrent retry sees the committed receipt.
  const locked = await lockSession(tx, sessionId, userId);
  if (locked.placement === 'reviveClassic')
    throw new ApiError('VALIDATION_FAILED', 'an ad revive is used through the revive endpoint');
  const s = await consumeLockedSession(tx, cfg, locked, now);
  if (!s) return { sessionId, placement: locked.placement, reward: locked.reward ?? {}, replayed: true };
  const src = { sourceType: 'AD_REWARD', sourceId: sessionId, transactionGroup: newId() };
  const a = cfg.shop.ads.placements;
  let reward: Record<string, unknown>;
  switch (s.placement) {
    case 'sparksRecharge': {
      const g = await grantCredits(
        tx,
        userId,
        policyFrom(cfg),
        a.sparksRecharge.credits,
        { sourceType: 'AD_REWARD', sourceId: sessionId, lotSource: 'FREE_GRANT' },
        now,
      );
      reward = { credits: a.sparksRecharge.credits, ...g };
      break;
    }
    case 'resultCoinsDouble': {
      const ctx = s.context as ResultContext;
      const bonus = await doubleBonus(tx, userId, ctx, a.resultCoinsDouble.maxBonus);
      await ensureWallets(tx, userId);
      await credit(tx, userId, 'coins', bonus, {
        sourceType: 'AD_DOUBLE',
        sourceId: `${ctx.kind}:${ctx.id}`,
        transactionGroup: src.transactionGroup,
      });
      reward = { coins: bonus };
      break;
    }
    case 'shopDailyGems':
      await ensureWallets(tx, userId);
      await credit(tx, userId, 'gems', a.shopDailyGems.gems, src);
      reward = { gems: a.shopDailyGems.gems };
      break;
    case 'shopFreeCoins':
      await ensureWallets(tx, userId);
      await credit(tx, userId, 'coins', a.shopFreeCoins.coins, src);
      reward = { coins: a.shopFreeCoins.coins };
      break;
    default:
      throw new ApiError('VALIDATION_FAILED', 'unknown placement');
  }
  await finishClaim(tx, sessionId, reward, now);
  return { sessionId, placement: s.placement, reward, replayed: false };
}

/** Classic ad revive: consume the session and record what it paid (the run change happens in solo.revive). */
export async function consumeReviveSession(
  tx: TxSql,
  cfg: GameConfig,
  userId: string,
  sessionId: string,
  runId: string,
  now: number,
): Promise<void> {
  const locked = await lockSession(tx, sessionId, userId);
  if (locked.placement !== 'reviveClassic') throw new ApiError('VALIDATION_FAILED', 'session is for another reward');
  const s = await consumeLockedSession(tx, cfg, locked, now);
  if (!s) throw new ApiError('INVALID_STATE', 'this ad was already used');
  if ((s.context as { runId?: string }).runId !== runId)
    throw new ApiError('VALIDATION_FAILED', 'session is for another run');
  await finishClaim(tx, sessionId, { lives: cfg.classic.revive.ad.restoredLives, runId }, now);
}

// ------------------------------------------------------------------ AdMob server-side verification (SSV)

/**
 * Verify an AdMob rewarded-ad SSV callback (https://developers.google.com/admob/android/ssv). Google signs the query
 * string (everything before `&signature=`) with ECDSA P-256 / SHA-256; the public keys are published at
 * https://www.gstatic.com/admob/reward/verifier-keys.json and need no secret. Returns the parsed parameters when the
 * signature is valid, null otherwise.
 */
export function parseSignedAdmobQuery(rawQuery: string) {
  if (rawQuery.length > 4096) return null;
  const q = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery;
  const at = q.indexOf('&signature=');
  if (at < 0) return null;
  const message = q.slice(0, at);
  const suffix = /^&signature=([A-Za-z0-9_-]{8,100}={0,2})&key_id=(\d{1,10})$/.exec(q.slice(at));
  if (!suffix) return null;
  const signed = new URLSearchParams(message);
  // Interpret only signed fields. Refuse duplicate fields even if a sender signed them.
  if (signed.has('key_id') || signed.has('signature') || new Set(signed.keys()).size !== signed.size) return null;
  return { message, signature: suffix[1]!, keyId: Number(suffix[2]), params: Object.fromEntries(signed) };
}

export async function verifyAdmobSsv(rawQuery: string, keys: { keyId: number; pem: string }[]) {
  const signed = parseSignedAdmobQuery(rawQuery);
  if (!signed) return null;
  const { params, message, signature, keyId } = signed;
  const key = keys.find((k) => k.keyId === keyId);
  if (!key) return null;
  try {
    const spki = pemToDer(key.pem);
    const pub = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const raw = derToRawSignature(base64UrlDecode(signature));
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pub,
      raw,
      new TextEncoder().encode(message),
    );
    return ok ? params : null;
  } catch {
    return null;
  }
}

function base64UrlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  return base64UrlDecode(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
}

/** ASN.1 DER ECDSA signature → IEEE P1363 r||s (32 + 32 bytes), the form WebCrypto verifies. */
export function derToRawSignature(der: Uint8Array): Uint8Array<ArrayBuffer> {
  if (der[0] !== 0x30) throw new Error('not a DER sequence');
  let i = 2;
  if (der[1] !== der.length - 2 || der.length > 72) throw new Error('invalid DER size');
  const read = (): Uint8Array => {
    if (der[i] !== 0x02) throw new Error('expected integer');
    const len = der[i + 1]!;
    const v = der.slice(i + 2, i + 2 + len);
    if (!len || len > 33 || v.length !== len || v[0]! >= 128 || (len > 1 && v[0] === 0 && v[1]! < 128))
      throw new Error('invalid integer');
    i += 2 + len;
    return v;
  };
  const fit = (v: Uint8Array) => {
    let x = v;
    while (x.length > 32 && x[0] === 0) x = x.slice(1);
    const out = new Uint8Array(32);
    out.set(x, 32 - x.length);
    return out;
  };
  const r = fit(read());
  const s = fit(read());
  if (i !== der.length) throw new Error('invalid signature length');
  const out = new Uint8Array(64);
  out.set(r, 0);
  out.set(s, 32);
  return out;
}

const ADMOB_KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';
const DAY_MS = 86_400_000;
const REFRESH_GAP_MS = 60_000;
type AdmobKey = { keyId: number; pem: string };
let keyCache: { at: number; keys: AdmobKey[] } | null = null;
let attemptedAt: number | undefined;
let pendingKeys: Promise<AdmobKey[]> | undefined;

/** Reuse current keys, with a throttled single-flight refresh for key rotation and outages. */
export function admobKeys(fetchImpl: typeof fetch, now: number, keyId: number): Promise<AdmobKey[]> {
  const current = keyCache && now - keyCache.at < DAY_MS ? keyCache.keys : undefined;
  if (current?.some((key) => key.keyId === keyId)) return Promise.resolve(current);
  if (pendingKeys) return pendingKeys;
  if (attemptedAt !== undefined && now - attemptedAt < REFRESH_GAP_MS) {
    if (current) return Promise.resolve(current);
    return Promise.reject(new ApiError('TEMPORARY_UNAVAILABLE', 'verifier keys unavailable'));
  }
  attemptedAt = now;
  pendingKeys = (async () => {
    try {
      const response = await fetchImpl(ADMOB_KEYS_URL, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('key fetch failed');
      const body = (await response.json()) as { keys?: AdmobKey[] };
      const keys = body.keys?.filter((k) => Number.isSafeInteger(k.keyId) && /^-----BEGIN PUBLIC KEY-----/.test(k.pem));
      if (!keys?.length) throw new Error('no verifier keys');
      keyCache = { at: now, keys };
      return keys;
    } catch {
      if (current) return current;
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'verifier keys unavailable');
    }
  })().finally(() => {
    pendingKeys = undefined;
  });
  return pendingKeys;
}

export const ADMOB_SETUP_MARKER = 'quizman-ssv-setup';

// Call only after signature verification. Dashboard probes must never enter the reward flow.
export function isAdmobSetupProbe(params: Record<string, string>, units: Record<string, string[]>) {
  if (params.custom_data !== ADMOB_SETUP_MARKER) return false;
  const dashboard = params.ad_unit === '1234567890' && params.transaction_id === '123456789';
  const configured = Object.values(units).some((allowed) => allowed.includes(params.ad_unit ?? ''));
  if (!dashboard && !configured) throw new ApiError('FORBIDDEN', 'unknown AdMob setup unit');
  return true;
}

/** Bind the provider event to the server-created session without sending a player ID to the ad network. */
export async function verifyAdPlacement(
  tx: TxSql,
  params: Record<string, string>,
  units: Record<string, string[]>,
  now: number,
) {
  const { custom_data: id, transaction_id: tid, ad_unit: unit } = params;
  const timestamp = Number(params.timestamp);
  if (!id || !UUID.test(id) || !tid || tid.length > 256 || !unit || !Number.isSafeInteger(timestamp))
    throw new ApiError('VALIDATION_FAILED', 'invalid ad event');
  const [row] = await tx<
    (Pick<SessionRow, 'session_id' | 'status' | 'expires_at' | 'placement'> & {
      created_at: Date;
      provider_tx_id: string | null;
    })[]
  >`SELECT session_id, status, expires_at, placement, created_at, provider_tx_id
    FROM economy.ad_sessions WHERE session_id=${id} AND provider='admob' FOR UPDATE`;
  if (!row || !units[row.placement]?.includes(unit)) throw new ApiError('FORBIDDEN', 'invalid ad placement');
  const skew = 120_000;
  if (timestamp < row.created_at.getTime() - skew || timestamp > now + skew)
    throw new ApiError('VALIDATION_FAILED', 'ad event time is outside the session');
  if (row.provider_tx_id && row.provider_tx_id !== tid)
    throw new ApiError('FORBIDDEN', 'ad session already has a different transaction');
  try {
    return await verifyLockedSession(tx, row, tid, now);
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === '23505')
      throw new ApiError('FORBIDDEN', 'ad transaction already used');
    throw error;
  }
}
