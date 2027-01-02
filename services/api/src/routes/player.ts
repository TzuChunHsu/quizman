import { createPlayerReport, isPlayerReport } from '../services/player-reports';
import { adAlias, levelPlayReady } from '../services/levelplay';
/**
 * Authenticated player routes (/v1/*). The client sends intents only — never score, balance, rating, role or actor.
 * Mutations that change value are idempotent (Idempotency-Key header) and commit together with their stored response.
 * Consumers: config.global (maintenance / min client), config.flags, config.topic, config.user, config.credits.
 */
import { matchReview, soloReview } from '../services/match-review';
import { Hono, type Context } from 'hono';
import {
  AnswerSubmissionZ,
  ApiError,
  CreateRoomReqZ,
  CreateRunReqZ,
  CreditExchangeReqZ,
  CreditQuoteReqZ,
  EntryQuoteReqZ,
  EquipReqZ,
  WardrobeOutfitReqZ,
  AppearancePresetReqZ,
  FinishReqZ,
  JoinRoomReqZ,
  NicknameReqZ,
  QueueJoinReqZ,
  ReportReqZ,
  RevisionReqZ,
  ReviveReqZ,
  AD_PLACEMENTS,
  SettingsPatchZ,
  PushDeviceZ,
  ShopPurchaseReqZ,
  ShopQuoteReqZ,
  STUDIO_CONTACT,
  uuid,
  sha256,
  RedeemReqZ,
  FriendLookupReqZ,
  FriendRequestReqZ,
  PresenceReqZ,
  ReferralBindReqZ,
  RoomInviteReqZ,
  SocialSettingsReqZ,
  ITEM_ID_RE,
} from '@ka/shared';
import { z } from 'zod';
import type { TxSql } from '@ka/db';
import type { AppEnv } from '../app';
import type { RedemptionKeys } from '../deps';
import { requireSession } from '../lib/auth';
import { assertClientSupported, assertFlag } from '../lib/guards';
import { body, idempotencyKey, ok, query } from '../lib/http';
import { isEtagMatch } from '../lib/cache-headers';
import { dropDevice, markOpened, pushOffered, saveDevice } from '../services/push';
import { withIdempotency } from '../lib/idempotency';
import { storeAppleAuthorizationCode } from '../services/apple-signin-tokens';
import { limitPlayer } from '../lib/edge-limit';
import { networkKey, rateLimit } from '../lib/ratelimit';
import { redemptionMailPresent } from '../services/schema-caps';

import { configKey, loadActiveConfig } from '../services/config-provider';
import { SharedCache } from '../services/shared-cache';

import { storeProductLive } from '../services/store-settlement';
import { rulesetId } from '../services/content';
import {
  claimAnyPending,
  creditProjection,
  exchangeQuote,
  executeExchange,
  policyFrom,
  withLeftToday,
} from '../services/credits';
import { history, rankedSummary } from '../services/history';
import { classicRank, rankedRank } from '../services/leaderboards';
import {
  changeRoomSettings,
  createRoom,
  joinRoom,
  leaveQueue,
  leaveRoom,
  queueTicket,
  rankedState,
  renewRoomTicket,
} from '../services/matches';
import { roomEntryQuote } from '../services/room-entry';
import { BOARD_LOOKS_ROWS, boardLooks, lookItems, LOOKS_MAX_ITEMS } from '../services/ticket-looks';
import { survivalCatalog } from '../services/category-banks';
import * as experience from '../services/experience';
import { publicTopics, topicNames, topicCatalog } from '../services/topics';
import { dayKey as rewardDay } from '@ka/shared';
import { rankedView } from '../services/ranked-track';
import { divisionFor, tierFor } from '@ka/game-engine';
import { claimSeasonReward, seasonRewardView } from '../services/season-rewards';
import { claimLevels, levelTrack } from '../services/level-track';
import { publicPlayer } from '../services/players';
import { currentSeason } from '../services/settlement';
import {
  evaluateAwards,
  awardsView,
  compactAwards,
  claimAchievement,
  claimAllAchievements,
  setShowcase,
  statsView,
} from '../services/stats';
import * as missions from '../services/missions';
import {
  assertActive,
  assertRegistered,
  assertSoloModeAllowed,
  ensureGuestEconomy,
  ensureProfile,
  existingPlayer,
  meDto,
  patchSettings,
  requestDeletion,
  restoreAccount,
} from '../services/profiles';
import { deletionMail, sendAccountMail } from '../services/account-mail';
import { renameNickname, renameQuote } from '../services/nickname';
import {
  equip,
  equippedArt,
  listCatalogPage,
  listShop,
  pictured,
  purchase,
  quote,
  visibleItem,
} from '../services/shop';
import { artScope, cdnFields, itemArt, withArt } from '../services/cosmetic-art';
import * as mail from '../services/mail';
import * as redemption from '../services/redemption';
import * as social from '../services/social';
import * as referral from '../services/referral';
import * as solo from '../services/solo';
import * as soloHot from '../services/solo-hot';
import * as ads from '../services/ads';

import * as notices from '../services/announcements';
import * as club from '../services/club';
import { readLiveOpsDay } from '../services/liveops-day';
import { acceptedEnvironments, checkAppTransaction, verifierFor, verifyAppleTransaction } from '../services/iap-apple';
import { recordGooglePurchase } from '../services/iap-google';
import { createPurchaseIntent, settleStoreTransaction } from '../services/iap-ledger';
import { cosmeticPurchasesOpen, storeReady, topUpsOpen } from '../services/iap-provider';

/** B11: room joins per network address per minute, on top of 20 per user. */
export const ROOM_JOIN_PER_ADDRESS_PER_MIN = 60;
const clientStore = (platform: string | undefined) =>
  platform?.toLowerCase() === 'android' ? ('play_store' as const) : ('app_store' as const);
/**
 * Guest policy C: anonymous accounts are free to make, so guest Classic runs are also limited per network address
 * (hashed, never stored raw; no device fingerprint). One office or school network stays well under it.
 */
export const GUEST_RUNS_PER_ADDRESS_PER_HOUR = 120;
/**
 * Guest policy rule 5 (2026-12-11): guests may claim eligible official rewards, so their claims are also limited per
 * network address. Eligibility itself (account and a finished run before the cutoff) is checked in services/mail.ts.
 */
export const GUEST_MAIL_CLAIMS_PER_ADDRESS_PER_HOUR = 30;
/** Custom redemption attempts (accepted or not) per player and per network address per hour. */
export const REDEEM_ATTEMPTS_PER_USER_PER_HOUR = 20;
export const REDEEM_ATTEMPTS_PER_ADDRESS_PER_HOUR = 60;

type C = Context<AppEnv>;

/** POST /v1/solo/runs/:runId/next and /answers: the two requests every solo question makes. */
const HOT_SOLO_PATH = /\/solo\/runs\/[0-9a-fA-F-]{36}\/(next|answers)$/;
/** How old the cached config may be for the client-version gate on the hot path (kill switches are read fresh). */
// Every open re-reads the active pointer and kill switches and refreshes this cache, so during play the gate is at most
// one question old.
const HOT_CONFIG_MAX_AGE_MS = 60_000;

const AnswerModeQ = z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']);

const soloCtx = (c: C): solo.SoloCtx => {
  const d = c.get('deps');
  return { sql: d.sql, now: d.now(), rng: d.rng, media: d.media };
};

async function privatePage(c: C, data: unknown, cacheControl = 'private, no-cache') {
  const etag = await sha256(JSON.stringify(data));
  const headers = {
    'Cache-Control': cacheControl,
    ETag: `W/"${etag}"`,
    Vary: 'Authorization, X-Client-Version',
  };
  if (isEtagMatch(c.req.header('If-None-Match'), etag)) return new Response(null, { status: 304, headers });
  return ok(c, data, 200, headers);
}

/** Run a value-changing mutation under the caller's idempotency scope. */
async function idem<T>(c: C, operation: string, payload: unknown, fn: Parameters<typeof withIdempotency<T>>[3]) {
  const d = c.get('deps');
  const r = await withIdempotency<T>(
    d.sql,
    { actor: c.get('user').userId, operation, key: idempotencyKey(c) },
    payload,
    fn,
  );
  return ok(c, r.body, r.status, r.replayed ? { 'Idempotent-Replayed': 'true' } : {});
}

const runIdParam = (c: C) => {
  const r = uuid.safeParse(c.req.param('runId'));
  if (!r.success) throw new ApiError('VALIDATION_FAILED', 'invalid run id');
  return r.data;
};

const activityUser = (c: C) => ({ userId: c.get('user').userId, sessionId: requireSession(c.get('user')) });

/** Who is asking, for announcement targeting (platform and version come from the app's own headers). */
const viewerOf = (c: C) =>
  notices.announcementViewer(
    c.get('profile').is_guest,
    c.req.header('X-Client-Platform'),
    c.req.header('X-Client-Version'),
  );

/** A malformed id in the path is the caller's mistake (VALIDATION_FAILED), not a server error. */
const idParam = (c: C, name: 'roomId' | 'userId' | 'mailId' | 'matchId' | 'seasonId') => {
  const r = uuid.safeParse(c.req.param(name));
  if (!r.success) throw new ApiError('VALIDATION_FAILED', `invalid ${name}`);
  return r.data;
};

// Only display hints are shared. Admission always reads rankedState independently.
const rankedHints = new SharedCache<{ MULTIPLE_CHOICE: boolean; TEXT_ENTRY: boolean }>(10000, 4);
export function playerRoutes() {
  const r = new Hono<AppEnv>();

  // ---- auth + profile + client gate
  r.use('*', async (c, next) => {
    const d = c.get('deps');
    const h = c.req.header('Authorization');
    if (!h?.startsWith('Bearer ')) throw new ApiError('UNAUTHORIZED', 'missing bearer token');
    const user = await d.auth.verify(h.slice(7));
    if (!user) throw new ApiError('UNAUTHORIZED', 'invalid or expired token');
    await limitPlayer(d.edge, user.userId);
    const now = d.now();
    const path = new URL(c.req.url).pathname;
    // Solo open/answer (the per-question hot path) read the active pointer, kill switches and the caller's ban and
    // deletion state inside their own single read (services/solo-hot.ts), so here they only
    // need a recent config for the client-version gate and no profile read (docs/PERFORMANCE_BENCHMARK.md §solo v3).
    const hot = c.req.method === 'POST' && HOT_SOLO_PATH.test(path);
    const active = await loadActiveConfig(d.sql, now, hot ? { maxAgeMs: HOT_CONFIG_MAX_AGE_MS } : {});
    const protoHeader = c.req.header('X-Protocol');
    // a protocol header that is not a whole number would compare as NaN and slip past the minimum
    if (protoHeader !== undefined && !/^\d{1,6}$/.test(protoHeader))
      throw new ApiError('VALIDATION_FAILED', 'X-Protocol must be a whole number');
    assertClientSupported(
      active.config,
      c.req.header('X-Client-Version'),
      protoHeader !== undefined ? Number(protoHeader) : undefined,
    );
    c.set('user', user);
    if (hot) return next();
    // the one request of a deleted account that is let through (it checks the account itself)
    if (c.req.method === 'POST' && path === '/v1/me/restore') return next();
    // the website serves people who already play; it never starts an account
    const profile = path.startsWith('/v1/web/')
      ? await existingPlayer(d.sql, user, now)
      : await ensureProfile(d.sql, active.config, user, d.rng, now);
    // reads and account deletion stay available to suspended players; everything else is blocked
    if (!(c.req.method === 'GET' || path.endsWith('/me/delete') || path.endsWith('/support')))
      assertActive(profile, now);
    c.set('user', user);
    c.set('profile', profile);
    await next();
  });

  // ---------------------------------------------------------------- me
  r.get('/me', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    await ensureGuestEconomy(d.sql, config, c.get('profile'), now);
    return ok(c, await meDto(d.sql, config, c.get('profile'), now));
  });

  r.patch('/me/settings', async (c) => {
    const patch = await body(c, SettingsPatchZ);
    const d = c.get('deps');
    const settings = await d.sql.begin((tx) => patchSettings(tx, c.get('user').userId, patch));
    return ok(c, { settings });
  });

  // V7 §9: what the rename sheet shows (free or paid, price, balance before and after, cooldown, quote expiry)
  r.get('/me/nickname/quote', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    return ok(c, await renameQuote(d.sql, config, c.get('profile'), now));
  });

  r.post('/me/nickname', async (c) => {
    const req = await body(c, NicknameReqZ);
    const d = c.get('deps');
    const now = d.now();
    const userId = c.get('user').userId;
    await rateLimit(d.sql, userId, 'nickname', 10, 3_600_000, now);
    const key = idempotencyKey(c);
    return idem(c, 'me.nickname', req, async (tx) => {
      const { config } = await loadActiveConfig(tx, now, { fresh: true });
      return {
        body: await renameNickname(tx, config, userId, req.nickname, now, {
          idempotencyKey: key,
          expect: req.expect,
        }),
      };
    });
  });

  r.post('/me/delete', async (c) => {
    const d = c.get('deps');
    await body(c, z.strictObject({ confirm: z.literal('DELETE') }));
    const user = c.get('user');
    const out = await d.sql.begin((tx) => requestDeletion(tx, user.userId, d.now()));
    // after the commit, and only for the request that did it
    if (d.mail && user.email && out.restoreUntil)
      await sendAccountMail(d.mail, deletionMail(user.email, out.restoreUntil, user.providers), d.log);
    return ok(c, out);
  });

  /** Takes a deletion back within 14 days, after signing in to the deleted account (ADR 0050). */
  r.post('/me/restore', async (c) => {
    const d = c.get('deps');
    await body(c, z.strictObject({ confirm: z.literal('RESTORE') }));
    return ok(c, await d.sql.begin((tx) => restoreAccount(tx, c.get('user').userId, d.now())));
  });

  /**
   * Sign in with Apple (ADR 0035): the app sends the one-time authorization code right after a native Apple sign-in or
   * link. The server exchanges it at Apple and keeps the sealed refresh token so the account deletion job can revoke
   * it. Only for an account that has Apple as a sign-in method; never needed to play, so the app ignores failures.
   */
  r.post('/auth/apple/authorization-code', async (c) => {
    const d = c.get('deps');
    const user = c.get('user');
    if (!d.appleSignIn) throw new ApiError('FEATURE_UNAVAILABLE', 'Sign in with Apple revocation is not configured');
    if (user.isGuest || !user.providers?.includes('apple'))
      throw new ApiError('FORBIDDEN', 'this account does not sign in with Apple');
    const req = await body(
      c,
      z.strictObject({
        authorizationCode: z
          .string()
          .min(8)
          .max(1024)
          .regex(/^[\x21-\x7e]+$/),
      }),
    );
    const client = d.appleSignIn;
    return idem(c, 'apple.authorization_code', { code: await sha256(req.authorizationCode) }, async (tx) => ({
      body: await storeAppleAuthorizationCode(tx, client, user.userId, req.authorizationCode),
    }));
  });

  // ---------------------------------------------------------------- official mailbox (NEW-MAIL-*)
  // Own mail only: a mail outside the caller's audience is NOT_FOUND. Claims change value, so they are idempotent.
  const mailConfig = async (c: C) => (await loadActiveConfig(c.get('deps').sql, c.get('deps').now())).config;

  r.get('/me/mail', async (c) => {
    const d = c.get('deps');
    if (!(await mailConfig(c)).flags.officialMail) return ok(c, { items: [], unread: 0, claimable: 0 });
    return ok(c, await mail.listMail(d.sql, c.get('profile'), d.now()));
  });

  r.get('/me/mail/unread-count', async (c) => {
    const d = c.get('deps');
    if (!(await mailConfig(c)).flags.officialMail) return ok(c, { unread: 0, claimable: 0 });
    return ok(c, await mail.mailCounts(d.sql, c.get('profile'), d.now()));
  });

  r.post('/me/mail/read-all', async (c) => {
    const d = c.get('deps');
    assertFlag(await mailConfig(c), 'officialMail');
    return ok(c, await d.sql.begin((tx) => mail.markAllRead(tx, c.get('profile'), d.now())));
  });

  const guestClaimLimit = async (c: C) => {
    if (!c.get('profile').is_guest) return;
    const net = await networkKey(c.req.header('CF-Connecting-IP'));
    const d = c.get('deps');
    if (net) await rateLimit(d.sql, net, 'guest.mail', GUEST_MAIL_CLAIMS_PER_ADDRESS_PER_HOUR, 3_600_000, d.now());
  };

  r.post('/me/mail/claim-all', async (c) => {
    const config = await mailConfig(c);
    assertFlag(config, 'officialMail');
    await guestClaimLimit(c);
    return idem(c, 'mail.claim-all', {}, async (tx) => ({
      body: await mail.claimAll(tx, config, c.get('profile'), c.get('deps').now()),
    }));
  });

  // reward history (mailbox V2): before /me/mail/:mailId so the word is not read as a mail id
  r.get('/me/mail/history', async (c) => {
    const d = c.get('deps');
    if (!(await mailConfig(c)).flags.officialMail) return ok(c, { items: [], nextCursor: null });
    const cursor = c.req.query('cursor');
    return ok(c, await mail.mailHistory(d.sql, c.get('profile'), cursor ? cursor.slice(0, 64) : null));
  });

  r.get('/me/mail/:mailId', async (c) => {
    const d = c.get('deps');
    assertFlag(await mailConfig(c), 'officialMail');
    return ok(c, await mail.getMail(d.sql, c.get('profile'), idParam(c, 'mailId'), d.now()));
  });

  r.post('/me/mail/:mailId/read', async (c) => {
    const d = c.get('deps');
    assertFlag(await mailConfig(c), 'officialMail');
    const id = idParam(c, 'mailId');
    return ok(c, await d.sql.begin((tx) => mail.markRead(tx, c.get('profile'), id, d.now())));
  });

  r.post('/me/mail/:mailId/claim', async (c) => {
    const config = await mailConfig(c);
    assertFlag(config, 'officialMail');
    const id = idParam(c, 'mailId');
    await guestClaimLimit(c);
    return idem(c, 'mail.claim', { mailId: id }, async (tx) => ({
      body: await mail.claimMail(tx, config, c.get('profile'), id, c.get('deps').now()),
    }));
  });

  // ---------------------------------------------------------------- custom redemption codes (ADR 0027)
  // Off unless flags.customRedeem is on AND REDEMPTION_HMAC_KEYS is configured.
  // The code is digested before anything else: the idempotency payload, logs and errors never hold it.
  const redeemGate = async (c: C) => {
    const d = c.get('deps');
    const config = (await loadActiveConfig(d.sql, d.now())).config;
    assertFlag(config, 'customRedeem');
    if (!d.redemptionKeys) throw new ApiError('FEATURE_UNAVAILABLE', 'redemption is not configured');
    if (c.get('profile').is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'sign in to redeem codes');
    return { config, keys: d.redemptionKeys };
  };
  const appRedeemGate = async (c: C) => {
    if ((c.req.header('X-Client-Platform') ?? '').toLowerCase() !== redemption.REDEEM_PLATFORM)
      throw new ApiError('FEATURE_UNAVAILABLE', 'redemption is not available on this platform');
    return redeemGate(c);
  };

  /** Limits, lockout and idempotency around one redemption. The app and the website share the same counters. */
  const redeemWith = async <T>(
    c: C,
    keys: RedemptionKeys,
    operation: string,
    work: (tx: TxSql, digests: redemption.CodeDigest[], now: number) => Promise<T>,
  ) => {
    const d = c.get('deps');
    const userId = c.get('user').userId;
    const now = d.now();
    await redemption.assertNotLocked(d.sql, userId, now);
    await rateLimit(d.sql, userId, 'redeem.attempt', REDEEM_ATTEMPTS_PER_USER_PER_HOUR, 3_600_000, now);
    const net = await networkKey(c.req.header('CF-Connecting-IP'));
    if (net) await rateLimit(d.sql, net, 'redeem.net', REDEEM_ATTEMPTS_PER_ADDRESS_PER_HOUR, 3_600_000, now);
    const input = await body(c, RedeemReqZ);
    const digests = await redemption.digestsFor(keys, input.code);
    try {
      if (!digests) throw new ApiError('NOT_FOUND', 'this code is not valid', { reason: 'INVALID' });
      return await idem(c, operation, { digest: digests[0]!.digest }, async (tx) => ({
        body: await work(tx, digests, now),
      }));
    } catch (e) {
      if (redemption.isRejection(e)) await redemption.recordFailure(d.sql, userId, now);
      throw e;
    }
  };

  r.post('/me/redeem', async (c) => {
    const { config, keys } = await appRedeemGate(c);
    return redeemWith(c, keys, 'redeem', (tx, digests, now) =>
      redemption.redeem(tx, config, c.get('profile'), digests, now),
    );
  });

  // The website (ADR 0052): the same codes and limits, a human check in front, and the reward goes to the mailbox.
  const webRedeemGate = async (c: C) => {
    const d = c.get('deps');
    const gate = await redeemGate(c);
    assertFlag(gate.config, 'officialMail');
    if (!d.humanCheck || !(await redemptionMailPresent(d.sql)))
      throw new ApiError('FEATURE_UNAVAILABLE', 'website redemption is not configured');
    return { ...gate, humanCheck: d.humanCheck };
  };

  // which game account the visitor signed in to, before a code is used on it
  r.get('/web/player', async (c) => {
    await webRedeemGate(c);
    return ok(c, { nickname: c.get('profile').nickname });
  });

  r.post('/web/redeem', async (c) => {
    const { keys, humanCheck } = await webRedeemGate(c);
    const proof = c.req.header('X-Turnstile-Token');
    if (!proof || proof.length > 2048 || !(await humanCheck.verify(proof, c.req.header('CF-Connecting-IP'))))
      throw new ApiError('FORBIDDEN', 'human check failed', { check: 'HUMAN_CHECK' });
    return redeemWith(c, keys, 'redeem.web', (tx, digests, now) =>
      redemption.redeemToMail(tx, c.get('profile'), digests, now),
    );
  });

  r.get('/me/redeem/history', async (c) => {
    const d = c.get('deps');
    await appRedeemGate(c);
    return ok(c, await redemption.history(d.sql, c.get('profile')));
  });

  r.post('/me/mail/:mailId/archive', async (c) => {
    const d = c.get('deps');
    assertFlag(await mailConfig(c), 'officialMail');
    const id = idParam(c, 'mailId');
    return ok(c, await d.sql.begin((tx) => mail.archiveMail(tx, c.get('profile'), id, d.now())));
  });

  // Server-side statistics, achievements and milestones (NEW-PROF-01/03/04). Own data only; read-only.
  r.get('/me/ranked-track', async (c) => {
    const d = c.get('deps');
    const { config } = await loadActiveConfig(d.sql, d.now());
    const policy = config.rewards.rankedChests;
    return ok(c, {
      track:
        policy && !c.get('profile').is_guest
          ? await rankedView(d.sql, policy, c.get('user').userId, rewardDay(d.now(), config.global.rewardTimezone))
          : null,
    });
  });
  r.get('/me/season-rewards', async (c) => {
    const d = c.get('deps');
    const { config, releaseId } = await loadActiveConfig(d.sql, d.now());
    return ok(c, await seasonRewardView(d.sql, config, releaseId, c.get('user').userId));
  });
  r.post('/me/season-rewards/:seasonId/claim', async (c) => {
    const d = c.get('deps');
    const seasonId = idParam(c, 'seasonId');
    const { config, releaseId } = await loadActiveConfig(d.sql, d.now());
    return idem(c, 'season.claim', { seasonId }, async (tx) => ({
      body: await claimSeasonReward(tx, config, releaseId, c.get('user').userId, seasonId, d.now()),
    }));
  });
  r.get('/me/level-rewards', async (c) => {
    const d = c.get('deps');
    const { config, releaseId } = await loadActiveConfig(d.sql, d.now());
    return ok(c, await levelTrack(d.sql, config, releaseId, c.get('profile')));
  });
  r.post('/me/level-rewards/claim', async (c) => {
    const d = c.get('deps');
    const { config, releaseId } = await loadActiveConfig(d.sql, d.now());
    return idem(c, 'levels.claim', {}, async (tx) => ({
      body: await claimLevels(tx, config, releaseId, c.get('profile'), d.now()),
    }));
  });
  // Another player's public card, opened from a room, the VS screen or the friend list.
  r.get('/players/:userId', async (c) => {
    const d = c.get('deps');
    const userId = idParam(c, 'userId');
    await rateLimit(d.sql, c.get('user').userId, 'player.view', 240, 3_600_000, d.now());
    const active = await loadActiveConfig(d.sql, d.now());
    return ok(c, await publicPlayer(d.sql, active, c.get('profile'), userId, d.now()));
  });
  // MATCH_END can arrive before the settlement transaction commits. Return only the caller's receipt.
  r.get('/me/matches/:matchId/rewards', async (c) => {
    const d = c.get('deps');
    const matchId = idParam(c, 'matchId');
    const [receipt] = await d.sql`
 SELECT mp.coins_awarded::int + COALESCE((SELECT sum(l.delta) FROM economy.ledger l
 WHERE l.user_id=mp.user_id AND l.source_type='STREAK_BREAKER' AND l.source_id=mp.match_id::text AND l.currency='coins'),0)::int AS coins,
 mp.xp_awarded AS xp, x.p->'rival' AS rival,x.p->'rated' AS rated,x.p->'opponentRating' AS "opponentRating", x.p->'bonus' AS bonus, x.p->'ratingParts' AS "ratingParts", mp.rating_before AS "ratingBefore", mp.rating_after AS "ratingAfter",
 (SELECT r.current_win_streak FROM game.matches m JOIN game.ratings r ON r.season_id=m.season_id AND r.answer_mode=m.answer_mode
 AND r.user_id=mp.user_id WHERE m.match_id=mp.match_id) AS streak FROM game.match_players mp
 LEFT JOIN LATERAL (SELECT p FROM ops.settlement_inbox i CROSS JOIN LATERAL jsonb_array_elements(i.result->'players') p WHERE i.match_id=mp.match_id AND p->>'userId'=mp.user_id::text LIMIT 1) x ON true
 WHERE mp.match_id=${matchId} AND mp.user_id=${c.get('user').userId}`;
    if (!receipt) {
      // 逛三園 keeps no match row: its receipt is only in the settlement
      const [game] = await d.sql`
        SELECT (p->>'coins')::int AS coins, (p->>'xp')::int AS xp FROM ops.settlement_inbox i
        CROSS JOIN LATERAL jsonb_array_elements(i.result->'players') p
        WHERE i.match_id = ${matchId} AND i.result->>'mode' = 'CATEGORY_SURVIVAL' AND p->>'userId' = ${c.get('user').userId}`;
      return ok(c, { receipt: game ?? null });
    }
    const { bonus, ratingParts, ratingBefore, ratingAfter, streak, rival, rated, opponentRating, ...paid } = receipt;
    if (rival) Object.assign(paid, { rival, rated, opponentRating });
    if (ratingAfter === null || ratingAfter === undefined)
      return ok(c, { receipt: { ...paid, ...(bonus ? { bonus } : {}) } });
    const { config } = await loadActiveConfig(d.sql, d.now());
    const place = (rating: number) => ({
      rating,
      tier: tierFor(config.tiers, rating),
      division: divisionFor(config.tiers, rating),
      progressPct: experience.rankedProgress(config, rating).progressPct,
      pointsToNext: experience.rankedProgress(config, rating).pointsToNext,
    });
    return ok(c, {
      receipt: {
        ...paid,
        ...(bonus ? { bonus } : {}),
        rating: {
          before: place(Number(ratingBefore)),
          after: place(Number(ratingAfter)),
          parts: ratingParts ?? [],
          streak: Number(streak ?? 0),
          // a win over an equal opponent, so the result page can say about how many wins the next tier is away
          winPoints: Math.max(1, Math.round(config.rating.k / 2)),
        },
      },
    });
  });

  // 復盤: the questions the caller really saw in a settled match, with the answer and the explanation of each. Never
  // served while the match runs, and only as long as the match plan is kept (7 days).
  r.get('/me/matches/:matchId/review', async (c) => {
    const d = c.get('deps');
    const matchId = idParam(c, 'matchId');
    return ok(c, { questions: await matchReview(d.sql, d.media, c.get('user').userId, matchId, d.now()) });
  });

  // the same for a finished solo run; its plan and answers are kept 7 days
  r.get('/me/runs/:runId/review', async (c) => {
    const d = c.get('deps');
    return ok(c, {
      questions: await soloReview(d.sql, d.media, c.get('user').userId, runIdParam(c), d.now()),
    });
  });

  r.get('/me/stats', async (c) => {
    const d = c.get('deps');
    const { releaseId } = await loadActiveConfig(d.sql, d.now());
    return ok(c, await statsView(d.sql, c.get('user').userId, releaseId));
  });

  r.get('/me/achievements', async (c) => {
    const d = c.get('deps');
    const { config, releaseId } = await loadActiveConfig(d.sql, d.now());
    const { view, ids } = query(
      c,
      z.object({ view: z.enum(['profile', 'unlocked']).optional(), ids: z.string().max(1600).optional() }),
    );
    const data = await awardsView(d.sql, c.get('user').userId, config, releaseId, !!view);
    return ok(c, view ? compactAwards(data, view, ids) : data);
  });

  // Achievement rewards (operations-ready §1): claimed once each; claim-all before :awardId so the word is not an id.
  r.post('/me/achievements/claim-all', async (c) => {
    const d = c.get('deps');
    const { config } = await loadActiveConfig(d.sql, d.now());
    assertFlag(config, 'achievementRewards');
    return idem(c, 'achievements.claim-all', {}, async (tx) => ({
      body: await claimAllAchievements(tx, config, c.get('profile'), d.now()),
    }));
  });

  r.post('/me/achievements/:awardId/claim', async (c) => {
    const d = c.get('deps');
    const awardId = z
      .string()
      .regex(/^[a-z0-9_]{1,64}$/)
      .parse(c.req.param('awardId'));
    const { config } = await loadActiveConfig(d.sql, d.now());
    assertFlag(config, 'achievementRewards');
    return idem(c, 'achievements.claim', { awardId }, async (tx) => ({
      body: await claimAchievement(tx, config, c.get('profile'), awardId, d.now()),
    }));
  });

  // Daily and weekly missions (operations-ready §3). The board is dealt on first look; claims are idempotent.
  r.get('/me/missions', async (c) => {
    const d = c.get('deps');
    const { config, releaseId } = await loadActiveConfig(d.sql, d.now());
    if (!config.flags.missions) return ok(c, { enabled: false });
    return ok(c, await d.sql.begin((tx) => missions.missionsView(tx, config, c.get('profile'), d.now(), releaseId)));
  });

  const PeriodKeyZ = z.string().regex(/^(D:\d{4}-\d{2}-\d{2}|W:\d{4}-W\d{2})$/);

  r.post('/me/missions/chest/claim', async (c) => {
    const d = c.get('deps');
    const { periodKey } = await body(c, z.strictObject({ periodKey: PeriodKeyZ }));
    const { config } = await loadActiveConfig(d.sql, d.now());
    assertFlag(config, 'missions');
    return idem(c, 'missions.chest', { periodKey }, async (tx) => {
      const result = await missions.claimChest(tx, config, c.get('profile'), periodKey, d.now());
      if (!result.alreadyClaimed)
        await evaluateAwards(tx, c.get('user').userId, d.now(), 'missions.chest:' + periodKey);
      return { body: result };
    });
  });

  r.post('/me/missions/:missionId/claim', async (c) => {
    const d = c.get('deps');
    const missionId = z
      .string()
      .regex(/^[a-z0-9_-]{1,64}$/)
      .parse(c.req.param('missionId'));
    const { periodKey } = await body(c, z.strictObject({ periodKey: PeriodKeyZ }));
    const { config } = await loadActiveConfig(d.sql, d.now());
    assertFlag(config, 'missions');
    return idem(c, 'missions.claim', { periodKey, missionId }, async (tx) => {
      const result = await missions.claimMission(tx, config, c.get('profile'), periodKey, missionId, d.now());
      if (!result.alreadyClaimed)
        await evaluateAwards(tx, c.get('user').userId, d.now(), 'missions.claim:' + periodKey);
      return { body: result };
    });
  });

  r.put('/me/showcase', async (c) => {
    const { awardIds } = await body(c, z.strictObject({ awardIds: z.array(z.string().min(1).max(64)).max(10) }));
    const d = c.get('deps');
    const showcase = await d.sql.begin((tx) => setShowcase(tx, c.get('user').userId, awardIds));
    return ok(c, { showcase });
  });

  r.get('/me/history', async (c) => {
    const q = query(
      c,
      z.object({
        type: z.enum(['SOLO', 'MATCH']).optional(),
        mode: z.enum(['CLASSIC', 'TOPIC', 'RANKED', 'ROOM', 'CATEGORY_SURVIVAL']).optional(),
        answerMode: z.enum(['MULTIPLE_CHOICE', 'TEXT_ENTRY']).optional(),
        seasonId: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(50).default(30),
        runsBefore: z.string().max(200).optional(),
        matchesBefore: z.string().max(200).optional(),
      }),
    );
    return ok(c, await history(c.get('deps').sql, c.get('user').userId, { ...q, now: c.get('deps').now() }));
  });

  r.get('/me/ranked', async (c) => {
    const d = c.get('deps');
    const summary = await rankedSummary(d.sql, c.get('user').userId);
    const { config } = await loadActiveConfig(d.sql, d.now());
    if (!config.flags.rankedProgress) return ok(c, summary);
    // V7 §15: display-only tier progress for each season line; ratings themselves are untouched
    return ok(c, {
      ...summary,
      seasons: summary.seasons.map((s) => ({ ...s, progress: experience.rankedProgress(config, s.rating) })),
    });
  });

  // NEW-UI-10 個人名次: the caller's own place on one board, same filters and tie order as the public page.
  r.get('/me/leaderboard-rank', async (c) => {
    const d = c.get('deps');
    const userId = c.get('user').userId;
    const q = query(
      c,
      z.discriminatedUnion('board', [
        z.object({ board: z.literal('ranked'), answerMode: AnswerModeQ, precision: z.literal('bounded').optional() }),
        z.object({
          board: z.literal('classic'),
          answerMode: AnswerModeQ,
        }),
        // removed board (2026Q4): any topic query answers BOARD_REMOVED
        z.object({ board: z.literal('topic') }).passthrough(),
      ]),
    );
    if (q.board === 'topic')
      throw new ApiError('BOARD_REMOVED', 'the topic leaderboard was removed; topic progress is personal');
    if (q.board === 'ranked') {
      const season = await currentSeason(d.sql, d.now());
      if (!season) return ok(c, { ...q, seasonId: null, entry: null });
      return ok(c, {
        ...q,
        seasonId: season.season_id,
        entry: await rankedRank(d.sql, season.season_id, q.answerMode, userId, {
          now: d.now(),
          bounded: q.precision === 'bounded',
        }),
      });
    }
    const { config: cfg } = await loadActiveConfig(d.sql, d.now());
    const ruleset = await rulesetId('classic', q.answerMode, cfg);
    return ok(c, {
      ...q,
      kind: 'PURE' as const,
      ruleset,
      entry: await classicRank(d.sql, { answerMode: q.answerMode, ruleset, kind: 'PURE' }, userId, {
        now: d.now(),
      }),
    });
  });

  r.get('/me/equipment', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { releaseId, config } = await loadActiveConfig(d.sql, now);
    const equipped = await equippedArt(d.sql, releaseId, c.get('user').userId);
    const scope = artScope(config, c.req.header('X-Client-Version'));
    const art = await itemArt(
      d.sql,
      releaseId,
      Object.values(equipped).map((e) => e.itemId),
      ['equipped'],
      { scope, now, withRender: true },
    );
    // an equipped emote pack also needs its sticker pictures (detail variants) for the emote picker
    const pack = equipped.emote_pack?.itemId;
    if (pack) {
      const stickers = await itemArt(d.sql, releaseId, [pack], ['detail'], { scope, now, withRender: true });
      const s = stickers.get(pack);
      if (s) art.set(pack, { ...s, f: { ...s.f, ...(art.get(pack)?.f ?? {}) } });
    }
    const slots = Object.fromEntries(
      Object.entries(equipped).map(([slot, e]) => [slot, art.has(e.itemId) ? { ...e, art: art.get(e.itemId) } : e]),
    );
    return ok(c, { ...slots, ...(art.size ? { cdn: scope.cdn } : {}) });
  });

  // Opponent cosmetic sync: pictures for the public cosmetics other players wear in a room (item ids from the room's
  // LOBBY view). Only items of the active public catalog; read-only; flags.opponentCosmetics gates it.
  r.get('/cosmetics/looks', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    if (!active.config.flags.opponentCosmetics)
      throw new ApiError('FEATURE_UNAVAILABLE', 'opponent cosmetics are not enabled');
    const q = query(
      c,
      z.strictObject({
        items: z
          .string()
          .min(1)
          .max(LOOKS_MAX_ITEMS * 65),
      }),
    );
    const ids = [...new Set(q.items.split(','))];
    if (ids.length > LOOKS_MAX_ITEMS || !ids.every((id) => ITEM_ID_RE.test(id)))
      throw new ApiError('VALIDATION_FAILED', 'invalid item list');
    return ok(c, await lookItems(d.sql, active, ids, { clientVersion: c.req.header('X-Client-Version'), now }));
  });

  r.post('/me/equipment', async (c) => {
    const req = await body(c, EquipReqZ);
    const d = c.get('deps');
    const { releaseId } = await loadActiveConfig(d.sql, d.now());
    return ok(c, await d.sql.begin((tx) => equip(tx, releaseId, c.get('user').userId, req.slot, req.itemId)));
  });

  // ---------------------------------------------------------------- V7 wardrobe (equip, outfits, presets)
  const presetNo = (c: C) => {
    const n = Number(c.req.param('presetNo'));
    if (!Number.isInteger(n) || n < 1 || n > 10) throw new ApiError('VALIDATION_FAILED', 'invalid preset number');
    return n;
  };

  r.get('/me/wardrobe', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { releaseId, config } = await loadActiveConfig(d.sql, now);
    const view = await experience.wardrobeView(d.sql, config, releaseId, c.get('user').userId, now);
    // the owned shelf gets list variants; what is worn gets its equipped variants and render parameters
    const scope = artScope(config, c.req.header('X-Client-Version'));
    const ids = view.items.map((i) => i.itemId);
    const listArt = await itemArt(d.sql, releaseId, ids, ['list'], { scope, now });
    const worn = Object.values(view.equipped);
    const wornArt = await itemArt(d.sql, releaseId, worn, ['equipped'], { scope, now, withRender: true });
    const data =
      listArt.size || wornArt.size
        ? {
            ...view,
            items: withArt(view.items, listArt),
            equippedArt: Object.fromEntries(
              Object.entries(view.equipped).flatMap(([slot, id]) => (wornArt.has(id) ? [[slot, wornArt.get(id)]] : [])),
            ),
            cdn: scope.cdn,
          }
        : view;
    return privatePage(c, data, 'private, no-store');
  });

  r.post('/me/wardrobe/outfit', async (c) => {
    const req = await body(c, WardrobeOutfitReqZ);
    const d = c.get('deps');
    const { releaseId, config } = await loadActiveConfig(d.sql, d.now());
    const items = req.items as Record<string, string | null>;
    return ok(c, await d.sql.begin((tx) => experience.equipOutfit(tx, config, releaseId, c.get('user').userId, items)));
  });

  r.put('/me/wardrobe/presets/:presetNo', async (c) => {
    const req = await body(c, AppearancePresetReqZ);
    const no = presetNo(c);
    const d = c.get('deps');
    const { releaseId, config } = await loadActiveConfig(d.sql, d.now());
    const items = req.items as Record<string, string>;
    return ok(
      c,
      await d.sql.begin((tx) =>
        experience.savePreset(tx, config, releaseId, c.get('user').userId, no, req.name, items),
      ),
    );
  });

  r.delete('/me/wardrobe/presets/:presetNo', async (c) => {
    const no = presetNo(c);
    const d = c.get('deps');
    const { config } = await loadActiveConfig(d.sql, d.now());
    return ok(c, await d.sql.begin((tx) => experience.deletePreset(tx, config, c.get('user').userId, no)));
  });

  r.post('/me/wardrobe/presets/:presetNo/apply', async (c) => {
    const no = presetNo(c);
    const d = c.get('deps');
    const { releaseId, config } = await loadActiveConfig(d.sql, d.now());
    return ok(c, await d.sql.begin((tx) => experience.applyPreset(tx, config, releaseId, c.get('user').userId, no)));
  });

  // ---------------------------------------------------------------- topics (catalog + player progress)
  // Topic catalogue (NEW-TOPIC-02..05): public part cached per release, personal part per player.
  r.get('/topics', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    if (c.req.query('view') === 'names') return ok(c, await topicNames(d.sql, active.config, active.releaseId, now));
    if (c.req.query('view') === 'room') {
      const topics = await publicTopics(d.sql, active.config, active.releaseId, d.media, now);
      return ok(c, {
        topics: topics.map(({ topicId, name, category, tags, supportedAnswerModes }) => ({
          topicId,
          name,
          category,
          tags,
          supportedAnswerModes,
        })),
      });
    }
    return ok(c, await topicCatalog(d.sql, active.config, active.releaseId, d.media, c.get('user').userId, now));
  });

  // ---------------------------------------------------------------- Category Survival (逛三園) category picker
  r.get('/survival/categories', async (c) => {
    const d = c.get('deps');
    const active = await loadActiveConfig(d.sql, d.now());
    return ok(
      c,
      survivalCatalog(
        active.config,
        active.config.flags.categorySurvival
          ? await (d.categoryBanks?.heads ? d.categoryBanks.heads() : d.categoryBanks?.current())
          : undefined,
      ),
    );
  });

  // ---------------------------------------------------------------- solo
  r.post('/solo/entry-quotes', async (c) => {
    const req = await body(c, EntryQuoteReqZ);
    assertSoloModeAllowed(c.get('profile'), req.mode);
    const d = c.get('deps');
    const ctx = soloCtx(c);
    const active = await loadActiveConfig(d.sql, ctx.now, { fresh: true });
    await ensureGuestEconomy(d.sql, active.config, c.get('profile'), ctx.now);
    return ok(c, await solo.entryQuote(ctx, active, c.get('user').userId, req), 201);
  });

  r.post('/solo/runs', async (c) => {
    const req = await body(c, CreateRunReqZ);
    const ctx = soloCtx(c);
    if (c.get('profile').is_guest) {
      const net = await networkKey(c.req.header('CF-Connecting-IP'));
      if (net) await rateLimit(ctx.sql, net, 'guest.run', GUEST_RUNS_PER_ADDRESS_PER_HOUR, 3_600_000, ctx.now);
    }
    const active = await loadActiveConfig(ctx.sql, ctx.now, { fresh: true });
    return idem(c, 'solo.create', req, async (tx) => ({
      status: 201,
      body: await solo.createRun(tx, ctx, active, c.get('user').userId, req.quoteId, req.format),
    }));
  });

  r.get('/solo/runs/active', async (c) => {
    const ctx = soloCtx(c);
    const [run] = await ctx.sql<
      { run_id: string }[]
    >`SELECT run_id FROM game.solo_runs WHERE user_id = ${c.get('user').userId} AND state NOT IN ('FINISHED', 'CANCELLED')`;
    if (!run) return ok(c, { run: null, question: null });
    return ok(c, await solo.getRun(ctx.sql, ctx, c.get('user').userId, run.run_id));
  });

  r.get('/solo/runs/:runId', async (c) => {
    const ctx = soloCtx(c);
    return ok(c, await solo.getRun(ctx.sql, ctx, c.get('user').userId, runIdParam(c)));
  });

  r.post('/solo/runs/:runId/next', async (c) => {
    const { expectedRevision } = await body(c, RevisionReqZ);
    const ctx = soloCtx(c);
    const runId = runIdParam(c);
    const hot = await soloHot.openNextHot(ctx, c.get('user').userId, runId, expectedRevision);
    if (hot) return ok(c, hot);
    // not the common case: the locked path decides (the hot read already checked ban, deletion and maintenance)
    return ok(c, await solo.openNext(ctx.sql, ctx, c.get('user').userId, runId, expectedRevision));
  });

  r.post('/solo/runs/:runId/answers', async (c) => {
    const sub = await body(c, AnswerSubmissionZ);
    const ctx = soloCtx(c);
    const runId = runIdParam(c);
    // the hot read counts the answer limiter (120 per minute per player) and checks ban and deletion first
    const hot = await soloHot.submitAnswerHot(ctx, c.get('user').userId, runId, sub);
    if (hot) return ok(c, hot);
    return ok(c, await solo.submitAnswer(ctx.sql, ctx, c.get('user').userId, runId, sub));
  });

  r.post('/solo/runs/:runId/revive', async (c) => {
    const req = await body(c, ReviveReqZ);
    const ctx = soloCtx(c);
    const active = await loadActiveConfig(ctx.sql, ctx.now, { fresh: true });
    assertFlag(active.config, 'revive');
    const runId = runIdParam(c);
    return idem(c, `solo.revive:${runId}`, req, async (tx) => ({
      body: await solo.revive(
        tx,
        ctx,
        active.config,
        c.get('user').userId,
        runId,
        req.expectedRevision,
        req.method,
        req.adSessionId,
      ),
    }));
  });

  r.post('/solo/runs/:runId/finish', async (c) => {
    const req = await body(c, FinishReqZ);
    const ctx = soloCtx(c);
    const runId = runIdParam(c);
    return idem(c, `solo.finish:${runId}`, req, async (tx) => ({
      body: await solo.finish(tx, ctx, c.get('user').userId, runId, req.expectedRevision),
    }));
  });

  r.post('/solo/runs/:runId/cancel', async (c) => {
    const ctx = soloCtx(c);
    const runId = runIdParam(c);
    return idem(c, `solo.cancel:${runId}`, {}, async (tx) => ({
      body: await solo.cancel(tx, ctx, c.get('user').userId, runId),
    }));
  });

  // ---------------------------------------------------------------- play credits
  r.get('/credits', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    await ensureGuestEconomy(d.sql, config, c.get('profile'), now);
    const guest = c.get('profile').is_guest;
    const policy = policyFrom(config);
    await claimAnyPending(d.sql, c.get('user').userId, policy, now);
    return ok(c, {
      ...(await creditProjection(d.sql, c.get('user').userId, policy, now, config.credits.entryCost.CLASSIC)),
      // guests see the 柯基幣 offers only (guest policy rule 2, 2026-12-11)
      exchangeOffers: config.flags.creditExchange
        ? await withLeftToday(
            d.sql,
            c.get('user').userId,
            rewardDay(now, config.global.rewardTimezone),
            config.credits.exchangeOffers.filter((o) => !guest || o.currency === 'coins'),
          )
        : [],
    });
  });

  r.post('/credits/exchange-quotes', async (c) => {
    const req = await body(c, CreditQuoteReqZ);
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    assertFlag(active.config, 'creditExchange');
    await ensureGuestEconomy(d.sql, active.config, c.get('profile'), now);
    return ok(
      c,
      await exchangeQuote(
        d.sql,
        active.config,
        active.configHash,
        c.get('user').userId,
        req.offerId,
        now,
        c.get('profile').is_guest,
        req.quantity,
      ),
      201,
    );
  });

  r.post('/credits/exchanges', async (c) => {
    const req = await body(c, CreditExchangeReqZ);
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    assertFlag(active.config, 'creditExchange');
    return idem(c, 'credits.exchange', req, async (tx) => ({
      body: await executeExchange(tx, active.config, c.get('user').userId, req.quoteId, now),
    }));
  });

  // ---------------------------------------------------------------- shop
  r.get('/shop/catalog', async (c) => {
    const input = query(
      c,
      z.object({
        type: z
          .string()
          .regex(/^[a-z_]{1,40}$/)
          .optional(),
        currency: z.enum(['coins', 'gems']).optional(),
        /** the permanent shelf: what anybody can buy any day; older apps leave it out and get everything visible */
        sale: z.literal('1').optional(),
        limit: z.coerce.number().int().min(1).max(50).default(24),
        releaseId: z
          .string()
          .regex(/^[A-Za-z0-9._-]{3,64}$/)
          .optional(),
        sort: z.coerce.number().int().min(-2147483648).max(2147483647).optional(),
        itemId: z
          .string()
          .regex(/^[a-z0-9_-]{1,64}$/)
          .optional(),
      }),
    );
    const parts = [input.releaseId, input.sort, input.itemId];
    if (parts.some((part) => part !== undefined) && parts.some((part) => part === undefined))
      throw new ApiError('VALIDATION_FAILED', 'incomplete catalog cursor');
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    const catalog = await listCatalogPage(d.sql, active.releaseId, c.get('user').userId, now, {
      limit: input.limit,
      ...(input.type ? { type: input.type } : {}),
      ...(input.currency ? { currency: input.currency } : {}),
      ...(input.sale ? { forSale: true, rotating: active.config.flags.shopRotation } : {}),
      ...(input.releaseId !== undefined && input.sort !== undefined && input.itemId !== undefined
        ? { cursor: { releaseId: input.releaseId, sort: input.sort, itemId: input.itemId } }
        : {}),
    });
    // ASSET-09: list variants only; the ETag covers the CDN base and every hash, so new art is a new representation
    const scope = artScope(active.config, c.req.header('X-Client-Version'));
    const art = await itemArt(d.sql, active.releaseId, pictured(catalog.items), ['list'], { scope, now });
    const data = {
      ...catalog,
      items: withArt(catalog.items, art),
      ...cdnFields(scope, art),
      purchasesEnabled: cosmeticPurchasesOpen(active.config),
    };
    return privatePage(c, data);
  });

  // ASSET-09: one item's detail and equipped variants with render parameters, loaded when the player taps it
  r.get('/shop/items/:itemId/art', async (c) => {
    const itemId = c.req.param('itemId');
    if (!/^[a-z0-9_-]{1,64}$/.test(itemId)) throw new ApiError('VALIDATION_FAILED', 'invalid itemId');
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    const item = await visibleItem(d.sql, active.releaseId, c.get('user').userId, itemId, now);
    if (!item) throw new ApiError('NOT_FOUND', 'item not found');
    const scope = artScope(active.config, c.req.header('X-Client-Version'));
    const art = await itemArt(d.sql, active.releaseId, [itemId], ['detail', 'equipped'], {
      scope,
      now,
      withRender: true,
    });
    const data = {
      itemId,
      type: item.item_type,
      ...(art.size ? { cdn: scope.cdn } : {}),
      art: art.get(itemId) ?? null,
    };
    const etag = await sha256(JSON.stringify(data));
    const headers = {
      'Cache-Control': 'private, max-age=300',
      ETag: `W/"${etag}"`,
      Vary: 'Authorization, X-Client-Version',
    };
    if (isEtagMatch(c.req.header('If-None-Match'), etag)) return new Response(null, { status: 304, headers });
    return ok(c, data, 200, headers);
  });

  // V7 §8: today's and this week's featured shelves; deterministic, no rerolls, prices stay the catalog's
  r.get('/shop/rotation', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { releaseId, config } = await loadActiveConfig(d.sql, now);
    const rotation = await experience.shopRotation(d.sql, config, releaseId, c.get('user').userId, now);
    if (!rotation.enabled) return ok(c, rotation, 200, { 'Cache-Control': 'private, no-store' });
    const scope = artScope(config, c.req.header('X-Client-Version'));
    const art = await itemArt(d.sql, releaseId, pictured(rotation.items), ['list'], { scope, now });
    // the pictures of what is in a set travel on the set, as they do in the catalogue
    const items = rotation.items.map((i) => ('contents' in i ? { ...i, contents: withArt(i.contents, art) } : i));
    return ok(
      c,
      art.size ? { ...rotation, items, ...cdnFields(scope, art), art: Object.fromEntries(art) } : rotation,
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  });

  r.get('/shop', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now);
    const platform = clientStore(c.req.header('X-Client-Platform'));
    const skus =
      await d.sql`SELECT platform, product_id, gems FROM content.release_store_skus WHERE release_id = ${active.releaseId} AND visible ORDER BY gems`;
    // 2026Q4 store page: mark the recommended pack and attach 破冰首儲包 / 月卡 extras; a sold-out starter pack is hidden
    // (refunded purchases still count, Owner D2)
    const withProductExtras = async (rows: readonly Record<string, unknown>[]) => {
      const cfg = active.config;
      const bought = new Map<string, number>();

      // a product whose extras are not in this release's catalogue is not offered: the store would take the money
      // and the player would get an item the app cannot show (TASKS LIVEOPS-13, frame-geo-neon-corgi)
      const extraIds = [...new Set(cfg.shop.products.flatMap((p) => p.itemIds))];
      const catalogued = new Map(
        (extraIds.length
          ? await d.sql<
              {
                item_id: string;
                item_type: string;
                name: string;
                asset_id: string;
                owned: boolean;
                currency: 'gems' | 'coins' | null;
                price: number | null;
              }[]
            >`
              SELECT i.item_id, i.item_type, i.name, i.asset_id, v.item_id IS NOT NULL AS owned,
                CASE WHEN i.unlock_only OR i.available_to <= now() THEN NULL ELSE i.currency END AS currency, i.price
              FROM content.release_shop_items i
              LEFT JOIN economy.inventory v ON v.item_id = i.item_id AND v.user_id = ${c.get('user').userId}
              WHERE i.release_id = ${active.releaseId} AND i.item_id = ANY(${extraIds}::text[])`
          : []
        ).map((r) => [
          r.item_id,
          {
            itemId: r.item_id,
            type: r.item_type,
            name: r.name,
            assetId: r.asset_id,
            // the buyer sees this before paying: an item they have pays its shop price instead
            ...(r.owned && {
              owned: true,
              pays: r.currency && r.price ? { currency: r.currency, amount: Number(r.price) } : null,
            }),
          },
        ]),
      );
      const scope = artScope(cfg, c.req.header('X-Client-Version'));
      const art = await itemArt(d.sql, active.releaseId, [...catalogued.keys()], ['list'], { scope, now });
      for (const g of await d.sql<{ product_id: string; n: number }[]>`
          SELECT product_id, count(*)::int AS n FROM economy.store_grants
          WHERE user_id = ${c.get('user').userId} AND NOT over_limit GROUP BY product_id`)
        bought.set(g.product_id, g.n);
      return rows.flatMap((k) => {
        const productId = String(k.product_id);
        const product = cfg.shop.products.find((p) => p.productId === productId);
        const live = product && storeProductLive(cfg.flags, product.kind);
        if (product && (!live || !product.itemIds.every((i) => catalogued.has(i)))) return [];
        // a plain pack stays on sale after its first-purchase bonus; a limited pack is gone
        const spent = !!product?.purchaseLimit && (bought.get(productId) ?? 0) >= product.purchaseLimit;
        if (spent && product.kind !== 'GEM_PACK') return [];
        return [
          {
            ...k,
            recommended: cfg.shop.recommendedProductIds.includes(productId),
            extras: live
              ? {
                  kind: product.kind,
                  label: product.label,
                  note: product.note,
                  refTwd: product.refTwd,
                  bonusGems: spent ? 0 : product.bonusGems,
                  coins: spent ? 0 : product.coins,
                  credits: spent ? 0 : product.credits,
                  itemIds: spent ? [] : product.itemIds,
                  ...(art.size ? { cdn: scope.cdn } : {}),
                  items: spent ? [] : product.itemIds.map((id) => ({ ...catalogued.get(id)!, art: art.get(id) })),
                  passDays: product.passDays,
                  purchaseLimit: product.purchaseLimit,
                }
              : null,
          },
        ];
      });
    };
    const offers = active.config.flags.officialOffers
      ? await d.sql`SELECT offer_id, platform, product_id, display_name, starts_at, ends_at FROM content.release_official_offers
                    WHERE release_id = ${active.releaseId} AND (starts_at IS NULL OR starts_at <= ${new Date(now)}) AND (ends_at IS NULL OR ends_at > ${new Date(now)})`
      : [];
    return ok(c, {
      // store top-ups (儲值與禮包): open only where this deployment can verify the player's store (ADR 0040)
      purchasesEnabled: topUpsOpen(active.config) && storeReady(d, platform),
      items:
        c.req.query('includeItems') === 'false'
          ? []
          : await listShop(d.sql, active.releaseId, c.get('user').userId, now),
      // top-ups and store offers need a linked account (guest policy rule 6); guests buy items with 柯基幣
      gemPacks: topUpsOpen(active.config) && !c.get('profile').is_guest ? await withProductExtras(skus) : [],
      officialOffers: c.get('profile').is_guest ? [] : offers,
    });
  });

  // ---------------------------------------------------------------- store purchases (ADR 0031, ADR 0040)
  // A new purchase starts here, so this is where the shop switches apply. What was already paid is settled below
  // whatever the switches say.
  r.post('/iap/intents', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.strictObject({ platform: z.enum(['app_store', 'play_store']), productId: z.string().min(1).max(128) }),
    );
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    if (!topUpsOpen(active.config) || !storeReady(d, req.platform))
      throw new ApiError('FEATURE_UNAVAILABLE', 'store purchases are not available');
    if (c.get('profile').is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'link before buying');
    const userId = c.get('user').userId;
    await rateLimit(d.sql, userId, 'iap.intent', 20, 60000, now);
    return idem(c, 'iap.intent', req, async (tx) => ({
      status: 201,
      body: await createPurchaseIntent(tx, {
        userId,
        platform: req.platform,
        productId: req.productId,
        environment: d.storeEnvironment,
        releaseId: active.releaseId,
        now,
        products: active.config.shop.products,
      }),
    }));
  });

  // The app sends the store's evidence after a purchase (Apple's signed transaction, Google's purchase token) and
  // finishes the store transaction only after a definite answer (GRANTED, REFUNDED, REJECTED or OTHER_ACCOUNT). The
  // grant is unique per store transaction, so a fresh Idempotency-Key per attempt is safe; a held (VERIFIED) or unpaid
  // (PENDING) answer can be retried later.
  r.post('/iap/transactions', async (c) => {
    const d = c.get('deps');
    const req = await body(
      c,
      z.discriminatedUnion('platform', [
        z.strictObject({ platform: z.literal('app_store'), signedTransaction: z.string().min(1).max(16384) }),
        z.strictObject({ platform: z.literal('play_store'), purchaseToken: z.string().min(1).max(4096) }),
      ]),
    );
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    if (!storeReady(d, req.platform)) throw new ApiError('FEATURE_UNAVAILABLE', 'store purchases are not available');
    if (c.get('profile').is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'link before buying');
    const userId = c.get('user').userId;
    idempotencyKey(c);
    await rateLimit(d.sql, userId, 'iap.transaction', 30, 60000, now);
    const settle = { callerUserId: userId, now, config, storeEnvironment: d.storeEnvironment };
    if (req.platform === 'play_store')
      return ok(
        c,
        (await recordGooglePurchase(d.sql, d.playApi!, req.purchaseToken, { ...settle, source: 'client' }, d.log)) ?? {
          status: 'PENDING',
        },
      );
    const verifiers = { primary: d.appleVerifier ?? null, sandbox: d.appleSandboxVerifier ?? null };
    const verified = await verifyAppleTransaction(
      verifierFor(verifiers, req.signedTransaction)!,
      req.signedTransaction,
      acceptedEnvironments(d.storeEnvironment, verifiers),
    );
    return idem(c, 'iap.transaction', req, async (tx) => ({
      body: await settleStoreTransaction(tx, verified, { ...settle, source: 'client' }),
    }));
  });

  // IAP-03: StoreKit's signed AppTransaction proves a genuine install of this app and the store environment it runs
  // in (Production, Sandbox for TestFlight and App Review, Xcode). Read-only: it records nothing and grants nothing.
  r.post('/iap/app-transaction', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ signedAppTransaction: z.string().min(1).max(16384) }));
    const now = d.now();
    const verifiers = { primary: d.appleVerifier ?? null, sandbox: d.appleSandboxVerifier ?? null };
    const verifier = verifierFor(verifiers, req.signedAppTransaction);
    if (!verifier?.verifyAppTransaction) throw new ApiError('FEATURE_UNAVAILABLE', 'store purchases are not available');
    const userId = c.get('user').userId;
    await rateLimit(d.sql, userId, 'iap.app_transaction', 10, 60000, now);
    return ok(c, await checkAppTransaction(d.sql, verifier, req.signedAppTransaction, userId));
  });

  r.post('/shop/quotes', async (c) => {
    const req = await body(c, ShopQuoteReqZ);
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    assertFlag(active.config, 'purchases');
    await ensureGuestEconomy(d.sql, active.config, c.get('profile'), now);
    return ok(
      c,
      await quote(
        d.sql,
        active.config,
        active.releaseId,
        c.get('user').userId,
        req.itemId,
        now,
        c.get('profile').is_guest,
        await experience.dailyDiscountPct(d.sql, active.config, active.releaseId, req.itemId, now),
      ),
      201,
    );
  });

  r.post('/shop/purchases', async (c) => {
    const req = await body(c, ShopPurchaseReqZ);
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    assertFlag(active.config, 'purchases');
    return idem(c, 'shop.purchase', req, async (tx) => {
      const [q] = await tx<
        { item_id: string }[]
      >`SELECT item_id FROM economy.price_quotes WHERE quote_id = ${req.quoteId}`;
      // the day's discount is recomputed here, so a quote taken before midnight fails with PRICE_CHANGED after it
      const pct = q ? await experience.dailyDiscountPct(tx, active.config, active.releaseId, q.item_id, now) : 0;
      const result = await purchase(
        tx,
        active.releaseId,
        c.get('user').userId,
        req.quoteId,
        now,
        active.config.flags.cosmeticCollections,
        pct,
      );
      await evaluateAwards(tx, c.get('user').userId, now, 'purchase:' + req.quoteId);
      return { body: result };
    });
  });

  // ---------------------------------------------------------------- home / announcements
  r.get('/home', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    // The lobby preview carries the board notice plus room for an unread login popup and a home banner (§7):
    // those sort right after urgent notices, and an older app still reads only the first item.
    const limit = c.req.query('preview') === '1' ? 3 : 20;
    const active = await loadActiveConfig(d.sql, now);
    const { items: announcements, unreadCount } = await notices.homeAnnouncements(d.sql, {
      releaseId: active.releaseId,
      viewer: viewerOf(c),
      userId: c.get('user').userId,
      limit,
      now,
      media: d.media,
    });
    const data = {
      cards: active.config.ui.homeCards,
      // the release the notices belong to, so the lobby can mark an urgent notice read
      releaseId: active.releaseId,
      announcements,
      maintenance: active.config.global.maintenance,
      ...(unreadCount === null ? {} : { unreadCount }),
    };
    // Hash the current eligible window, not just the active release: notices may start or expire without a release.
    const etag = await sha256(JSON.stringify(data));
    const headers = { 'Cache-Control': 'private, no-cache', ETag: `W/"${etag}"`, Vary: 'Authorization' };
    if (isEtagMatch(c.req.header('If-None-Match'), etag)) return new Response(null, { status: 304, headers });
    return ok(c, data, 200, headers);
  });

  r.get('/announcements', async (c) => {
    const input = query(
      c,
      z.object({
        limit: z.coerce.number().int().min(1).max(20).default(12),
        releaseId: z
          .string()
          .regex(/^[A-Za-z0-9._-]{3,64}$/)
          .optional(),
        after: uuid.optional(),
      }),
    );
    if ((input.releaseId === undefined) !== (input.after === undefined))
      throw new ApiError('VALIDATION_FAILED', 'incomplete announcement cursor');
    const d = c.get('deps');
    const now = d.now();
    const { releaseId } = await loadActiveConfig(d.sql, now, { fresh: true });
    if (input.releaseId !== undefined && input.releaseId !== releaseId)
      throw new ApiError('CONFLICT', 'announcement release changed; restart from the first page');
    // Resolve the anchor and page with one SQL round trip, retaining PostgreSQL's timestamp precision. A left
    // join distinguishes a valid exhausted cursor (one null row) from an unknown or not-yet-visible cursor.

    const viewer = viewerOf(c);
    const userId = c.get('user').userId;
    const rows = await d.sql<
      ({ announcement_id: string; title: string; body: string; read: boolean | null } | { announcement_id: null })[]
    >`
      WITH anchor AS (
        ${
          input.after
            ? d.sql`SELECT starts_at FROM content.release_announcements
                WHERE release_id = ${releaseId} AND announcement_id = ${input.after}
                  AND (starts_at IS NULL OR starts_at <= ${new Date(now)})`
            : d.sql`SELECT NULL::timestamptz AS starts_at`
        }
      )
      SELECT notice.announcement_id, notice.title, notice.body,
             ${d.sql`notice.link_url, notice.starts_at, notice.ends_at, notice.category, notice.priority,
                         notice.pinned, notice.urgent, notice.action_screen,
                         notice.object_key, notice.media_alt, notice.media_width, notice.media_height,`}
             ${d.sql`EXISTS (
                   SELECT 1 FROM game.announcement_reads
                   WHERE user_id = ${userId} AND release_id = ${releaseId} AND announcement_id = notice.announcement_id
                 )`} AS read
      FROM anchor
      LEFT JOIN LATERAL (
        SELECT announcement_id, title, body, starts_at
          ${d.sql`, n.link_url, n.ends_at, n.category, n.priority, n.pinned, n.urgent, n.action_screen,
                      m.object_key, m.alt AS media_alt, m.width AS media_width, m.height AS media_height`}
        FROM content.release_announcements n
        ${d.sql`LEFT JOIN content.media_versions m ON m.media_version_id = n.media_version_id`}
        WHERE release_id = ${releaseId}
          AND (starts_at IS NULL OR starts_at <= ${new Date(now)})
          AND (ends_at IS NULL OR ends_at > ${new Date(now)})
          ${d.sql`AND NOT n.pinned ${notices.visibleToViewer(d.sql, viewer)}`}
          ${
            input.after
              ? d.sql`AND (
                     (anchor.starts_at IS NULL AND starts_at IS NULL AND announcement_id > ${input.after})
                     OR (anchor.starts_at IS NOT NULL AND (starts_at IS NULL OR starts_at < anchor.starts_at
                         OR (starts_at = anchor.starts_at AND announcement_id > ${input.after})))
                   )`
              : d.sql``
          }
        ORDER BY starts_at DESC NULLS LAST, announcement_id ASC
        LIMIT ${input.limit + 1}
      ) notice ON true
      ORDER BY notice.starts_at DESC NULLS LAST, notice.announcement_id ASC`;
    if (!rows.length) throw new ApiError('VALIDATION_FAILED', 'invalid announcement cursor');
    const window = rows.filter((row) => row.announcement_id !== null);
    const page = window.slice(0, input.limit);
    const last = page.at(-1);
    const nextCursor = last && window.length > input.limit ? { releaseId, after: last.announcement_id } : null;
    const items = await notices.announcementImages(page as never[], d.media, now);
    // pinned notices sit on a shelf above the stream (first page only) and are left out of the stream itself
    const pinned =
      input.after === undefined
        ? await notices.pinnedAnnouncements(d.sql, { releaseId, viewer, userId, now, media: d.media })
        : undefined;
    const data = { releaseId, items, nextCursor, ...(pinned ? { pinned } : {}) };
    const etag = await sha256(JSON.stringify(data));
    const headers = { 'Cache-Control': 'private, no-cache', ETag: `W/"${etag}"`, Vary: 'Authorization' };
    if (isEtagMatch(c.req.header('If-None-Match'), etag)) return new Response(null, { status: 304, headers });
    return ok(c, data, 200, headers);
  });

  r.put('/announcements/:releaseId/:announcementId/read', async (c) => {
    const releaseId = c.req.param('releaseId');
    const notice = uuid.safeParse(c.req.param('announcementId'));
    if (!/^[A-Za-z0-9._-]{3,64}$/.test(releaseId) || !notice.success)
      throw new ApiError('VALIDATION_FAILED', 'invalid announcement identity');
    const d = c.get('deps');
    const userId = c.get('user').userId;

    const viewer = viewerOf(c);
    await d.sql.begin(async (tx) => {
      const [profile] = await tx<{ deleted_at: Date | null }[]>`
        SELECT deleted_at FROM game.profiles WHERE user_id = ${userId} FOR UPDATE`;
      if (!profile || profile.deleted_at) throw new ApiError('UNAUTHORIZED', 'account deleted');
      const now = new Date(d.now());
      const [result] = await tx<{ active: boolean; visible: boolean }[]>`
        WITH active AS (
          SELECT release_id FROM content.active_release WHERE id = 1 AND release_id = ${releaseId}
        ), visible AS (
          SELECT n.release_id, n.announcement_id FROM content.release_announcements n
          JOIN active USING (release_id)
          WHERE n.announcement_id = ${notice.data} AND (n.starts_at IS NULL OR n.starts_at <= ${now})
            AND (n.ends_at IS NULL OR n.ends_at > ${now})
            ${notices.visibleToViewer(tx, viewer)}
        ), recorded AS (
          INSERT INTO game.announcement_reads (user_id, release_id, announcement_id)
          SELECT ${userId}, release_id, announcement_id FROM visible
          ON CONFLICT DO NOTHING
        )
        SELECT EXISTS (SELECT 1 FROM active) AS active, EXISTS (SELECT 1 FROM visible) AS visible`;
      if (!result?.active) throw new ApiError('CONFLICT', 'announcement release changed; restart from the first page');
      if (!result.visible) throw new ApiError('NOT_FOUND', 'announcement unavailable');
    });
    return ok(c, { read: true }, 200, { 'Cache-Control': 'private, no-store' });
  });

  // ---------------------------------------------------------------- rooms & ranked queue
  // Use the admission checks without reserving an activity, writing a rating or minting a ticket.
  r.get('/ranked/availability', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    const available = async (mode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY') => {
      try {
        await rankedState(d.sql, active, mode, now, true);
        return true;
      } catch (err) {
        if (
          err instanceof ApiError &&
          (['QUEUE_CLOSED', 'MODE_DISABLED', 'MAINTENANCE'].includes(err.code) ||
            err.details?.reason === 'NO_ACTIVE_SEASON')
        )
          return false;
        throw err;
      }
    };
    c.header('Cache-Control', 'private, no-store');
    const key = configKey(active);
    const hit = rankedHints.peek(key, now);
    if (hit) return ok(c, hit);
    const hints = { MULTIPLE_CHOICE: await available('MULTIPLE_CHOICE'), TEXT_ENTRY: await available('TEXT_ENTRY') };
    rankedHints.set(key, hints, now);
    return ok(c, hints);
  });

  r.post('/rooms', async (c) => {
    const input = await body(
      c,
      z.union([CreateRoomReqZ, z.strictObject({ previousRoomId: uuid, settings: CreateRoomReqZ })]),
    );
    const req = 'settings' in input ? input.settings : input;
    const d = c.get('deps');
    const now = d.now();
    await rateLimit(d.sql, c.get('user').userId, 'room.create', 10, 600_000, now);
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    const p = c.get('profile');
    return ok(
      c,
      await createRoom(
        d.sql,
        {
          rng: d.rng,
          now,
          ticketSecret: d.secrets.ticket,
          realtime: d.realtime,
          inviteBaseUrl: d.inviteBaseUrl,
          realtimePublicUrl: d.realtimePublicUrl,
          categoryBanks: d.categoryBanks,
        },
        active,
        { ...activityUser(c), nickname: p.nickname },
        req,
        'previousRoomId' in input ? input.previousRoomId : undefined,
      ),
      201,
    );
  });

  r.put('/rooms/:roomId/settings', async (c) => {
    const req = await body(c, CreateRoomReqZ);
    const d = c.get('deps');
    const now = d.now();
    const userId = c.get('user').userId;
    await rateLimit(d.sql, userId, 'room.settings', 30, 600_000, now);
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    return ok(
      c,
      await changeRoomSettings(
        d.sql,
        { now, realtime: d.realtime, categoryBanks: d.categoryBanks },
        active,
        userId,
        idParam(c, 'roomId'),
        req,
      ),
    );
  });

  r.post('/rooms/join', async (c) => {
    const req = await body(c, JoinRoomReqZ);
    const d = c.get('deps');
    const now = d.now();
    await rateLimit(d.sql, c.get('user').userId, 'room.join', 20, 60_000, now); // slows code enumeration
    // guest accounts are free to make, so codes are also limited per network address (a class on one school
    // network joining one room stays well under it)
    const net = await networkKey(c.req.header('CF-Connecting-IP'));
    if (net) await rateLimit(d.sql, net, 'room.join', ROOM_JOIN_PER_ADDRESS_PER_MIN, 60_000, now);
    const active = await loadActiveConfig(d.sql, now);
    const p = c.get('profile');
    return ok(
      c,
      await joinRoom(
        d.sql,
        { now, ticketSecret: d.secrets.ticket, realtimePublicUrl: d.realtimePublicUrl },
        active,
        { ...activityUser(c), nickname: p.nickname },
        req.code,
        req.inviteToken,
        req.expectedRoomId,
      ),
    );
  });

  r.post('/rooms/:roomId/ticket', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    await rateLimit(d.sql, c.get('user').userId, 'room.ticket', 30, 60_000, now);
    const p = c.get('profile');
    return ok(
      c,
      await renewRoomTicket(
        d.sql,
        { now, ticketSecret: d.secrets.ticket, realtimePublicUrl: d.realtimePublicUrl, realtime: d.realtime },
        { ...activityUser(c), nickname: p.nickname },
        idParam(c, 'roomId'),
      ),
    );
  });

  r.post('/rooms/:roomId/entry-quotes', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const userId = c.get('user').userId;
    await rateLimit(d.sql, userId, 'room.entryQuote', 20, 60_000, now);
    const roomId = idParam(c, 'roomId');
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    // guests pay with their own play credits, as for a Topic Challenge (GUEST_POLICY.md)
    await ensureGuestEconomy(d.sql, active.config, c.get('profile'), now);
    const m = await d.realtime.memberStatus({ roomId, userId }).catch(() => {
      throw new ApiError('TEMPORARY_UNAVAILABLE', 'room service unavailable');
    });
    return ok(c, await roomEntryQuote(d.sql, active, userId, { roomId, member: m.member }, now), 201);
  });

  r.post('/rooms/:roomId/leave', async (c) => {
    const d = c.get('deps');
    await leaveRoom(d.sql, d.realtime, activityUser(c), idParam(c, 'roomId'), d.now());
    return ok(c, { left: true });
  });

  r.post('/matchmaking/tickets', async (c) => {
    const req = await body(c, QueueJoinReqZ);
    assertRegistered(c.get('profile'));
    const d = c.get('deps');
    const now = d.now();
    await rateLimit(d.sql, c.get('user').userId, 'queue', 30, 600_000, now);
    const active = await loadActiveConfig(d.sql, now, { fresh: true });
    const p = c.get('profile');
    return ok(
      c,
      await queueTicket(
        d.sql,
        { now, ticketSecret: d.secrets.ticket, realtimePublicUrl: d.realtimePublicUrl, realtime: d.realtime },
        active,
        { ...activityUser(c), nickname: p.nickname },
        req.answerMode,
      ),
      201,
    );
  });

  r.delete('/matchmaking', async (c) => {
    const d = c.get('deps');
    await leaveQueue(d.sql, activityUser(c), d.now());
    return ok(c, { left: true });
  });

  // ---------------------------------------------------------------- safety
  r.post('/reports', async (c) => {
    const req = await body(c, ReportReqZ);
    const d = c.get('deps');
    await rateLimit(d.sql, c.get('user').userId, 'report', 20, 3_600_000, d.now());
    if (isPlayerReport(req.targetType))
      return ok(c, { reportId: await d.sql.begin((tx) => createPlayerReport(tx, c.get('user').userId, req)) }, 201);
    const [row] = await d.sql<{ report_id: string }[]>`
      INSERT INTO game.reports (reporter_id, target_type, target_id, reason, note, context_id)
      VALUES (${c.get('user').userId}, ${req.targetType}, ${req.targetId}, ${req.reason}, ${req.note ?? null}, ${req.contextId ?? null}) RETURNING report_id`;
    await d.sql`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload) VALUES ('report', ${row!.report_id}, 'UPSERT', ${d.sql.json({ targetType: req.targetType, reason: req.reason })})`;
    return ok(c, { reportId: row!.report_id }, 201);
  });

  r.post('/blocks', async (c) => {
    const { userId } = await body(c, z.strictObject({ userId: uuid }));
    const d = c.get('deps');
    if (userId === c.get('user').userId) throw new ApiError('VALIDATION_FAILED', 'cannot block yourself');
    // blocking also ends a friendship, open friend requests and room invitations between the two
    await d.sql.begin(async (tx) => {
      await tx`INSERT INTO game.blocks (user_id, blocked_user_id) VALUES (${c.get('user').userId}, ${userId}) ON CONFLICT DO NOTHING`;
      await social.onBlocked(tx, c.get('user').userId, userId, d.now());
    });
    return ok(c, { blocked: true });
  });

  r.delete('/blocks/:userId', async (c) => {
    const d = c.get('deps');
    await d.sql`DELETE FROM game.blocks WHERE user_id = ${c.get('user').userId} AND blocked_user_id = ${idParam(c, 'userId')}`;
    return ok(c, { blocked: false });
  });

  // P0-06: the in-app support ticket form is retired (migration 0031 revokes the insert). Apps still sending tickets get
  // a refusal that names the studio's contact address; the text the player typed stays in their app.
  r.post('/support', () => {
    throw new ApiError('MODE_DISABLED', 'in-app support has moved to email', {
      reason: 'SUPPORT_MOVED',
      contactEmail: STUDIO_CONTACT.email,
    });
  });

  // ---------------------------------------------------------------- friends (SOC-01..05, services/social.ts)
  // Behind flags.friends (default off) and migration 0059; a database without 0059 answers FEATURE_UNAVAILABLE.
  const socialConfig = async (c: C, flag: 'friends' | 'referrals' = 'friends') => {
    const d = c.get('deps');
    const { config } = await loadActiveConfig(d.sql, d.now());
    await social.assertSocial(d.sql, config, flag);
    return config;
  };
  const uuidParam = (c: C, name: string) => {
    const v = uuid.safeParse(c.req.param(name));
    if (!v.success) throw new ApiError('VALIDATION_FAILED', `invalid ${name}`);
    return v.data;
  };

  r.get('/social/me', async (c) => {
    const config = await socialConfig(c);
    const d = c.get('deps');
    return ok(c, await social.socialMe(d.sql, config, c.get('profile'), d.now()));
  });
  r.post('/social/lookup', async (c) => {
    const config = await socialConfig(c);
    const { code } = await body(c, FriendLookupReqZ);
    const d = c.get('deps');
    return ok(c, await social.lookup(d.sql, config, c.get('profile'), code, d.now()));
  });
  r.put('/social/settings', async (c) => {
    await socialConfig(c);
    const patch = await body(c, SocialSettingsReqZ);
    const d = c.get('deps');
    return ok(c, await d.sql.begin((tx) => social.setSettings(tx, c.get('profile'), patch)));
  });
  r.post('/social/presence', async (c) => {
    const config = await socialConfig(c);
    const { state } = await body(c, PresenceReqZ);
    const d = c.get('deps');
    return ok(c, await social.touchPresence(d.sql, config, c.get('profile'), state, d.now()));
  });
  r.get('/friends', async (c) => {
    const config = await socialConfig(c);
    const d = c.get('deps');
    const page = await social.listFriends(d.sql, config, c.get('profile'), c.req.query('cursor') ?? null, d.now());
    const active = await loadActiveConfig(d.sql, d.now());
    const looks = await boardLooks(
      d.sql,
      active,
      page.friends.slice(0, BOARD_LOOKS_ROWS).map((f) => f.userId),
    );
    return ok(c, { ...page, friends: page.friends.map((f) => ({ ...f, looks: looks.get(f.userId) })) });
  });
  r.get('/friends/requests', async (c) => {
    const config = await socialConfig(c);
    const d = c.get('deps');
    return ok(c, await social.listRequests(d.sql, config, c.get('profile'), d.now()));
  });
  r.post('/friends/requests', async (c) => {
    const config = await socialConfig(c);
    const req = await body(c, FriendRequestReqZ);
    return idem(c, 'friends.request', req, async (tx) => ({
      body: await social.sendRequest(tx, config, c.get('profile'), req, c.get('deps').now()),
    }));
  });
  r.post('/friends/requests/:requestId/:action{accept|reject|cancel}', async (c) => {
    const config = await socialConfig(c);
    const requestId = uuidParam(c, 'requestId');
    const action = c.req.param('action') as 'accept' | 'reject' | 'cancel';
    return idem(c, `friends.${action}`, { requestId }, async (tx) => ({
      body: await social.decideRequest(tx, config, c.get('profile'), requestId, action, c.get('deps').now()),
    }));
  });
  r.get('/friends/invitations', async (c) => {
    await socialConfig(c);
    const d = c.get('deps');
    return ok(c, await social.listInvitations(d.sql, c.get('profile'), d.now()));
  });
  r.post('/friends/invitations/:invitationId/:action{accept|decline}', async (c) => {
    await socialConfig(c);
    const invitationId = uuidParam(c, 'invitationId');
    const accept = c.req.param('action') === 'accept';
    const d = c.get('deps');
    return ok(
      c,
      await d.sql.begin((tx) => social.answerInvitation(tx, c.get('profile'), invitationId, accept, d.now())),
    );
  });
  r.post('/friends/:userId/invite', async (c) => {
    const config = await socialConfig(c);
    const friendId = idParam(c, 'userId');
    const { roomCode } = await body(c, RoomInviteReqZ);
    const d = c.get('deps');
    return ok(
      c,
      await d.sql.begin((tx) => social.inviteToRoom(tx, config, c.get('profile'), friendId, roomCode, d.now())),
      201,
    );
  });
  r.delete('/friends/:userId', async (c) => {
    await socialConfig(c);
    const friendId = idParam(c, 'userId');
    const d = c.get('deps');
    return ok(c, await d.sql.begin((tx) => social.removeFriend(tx, c.get('profile'), friendId)));
  });
  r.get('/blocks', async (c) => {
    const config = await socialConfig(c);
    return ok(c, await social.listBlocks(c.get('deps').sql, config, c.get('profile')));
  });

  // ---------------------------------------------------------------- 好友集結大作戰 referral (SOC-06..09, services/referral.ts)
  r.get('/referral', async (c) => {
    const config = await socialConfig(c, 'referrals');
    const d = c.get('deps');
    return ok(c, await referral.referralStatus(d.sql, config, c.get('profile'), d.now()));
  });
  // the preview names the inviter before anything is bound; binding needs confirm: true and never makes friends
  r.post('/referral/preview', async (c) => {
    const config = await socialConfig(c, 'referrals');
    const { code } = await body(c, FriendLookupReqZ);
    const d = c.get('deps');
    return ok(c, await referral.previewInviter(d.sql, config, c.get('profile'), code, d.now()));
  });
  r.post('/referral/bind', async (c) => {
    const config = await socialConfig(c, 'referrals');
    const req = await body(c, ReferralBindReqZ);
    return idem(c, 'referral.bind', req, async (tx) => ({
      body: await referral.bindInviter(tx, config, c.get('profile'), req.code, c.get('deps').now()),
    }));
  });

  // ---- 2026Q4 live ops: rewarded ads, QuizMan 俱樂部月卡, 每週補給, 每日場次獎勵 (docs/ECONOMY_REWORK_2026Q4.md)
  const AdStartZ = z.strictObject({
    lpApp: z
      .string()
      .regex(/^[a-zA-Z0-9]{5,64}$/)
      .optional(),
    placement: z.enum(AD_PLACEMENTS),
    context: z.record(z.string(), z.union([z.string().max(64), z.number()])).optional(),
  });
  const sessionIdParam = (c: C) => {
    const v = uuid.safeParse(c.req.param('sessionId'));
    if (!v.success) throw new ApiError('VALIDATION_FAILED', 'invalid session id');
    return v.data;
  };
  const userCtx = (c: C) => ({ userId: c.get('user').userId, isGuest: c.get('profile').is_guest });

  r.get('/liveops', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    const u = userCtx(c);
    // Hide new views for a missing or mismatched platform. Pending claims remain available.
    const { lpApp, lpUnit } = c.req.query();
    const needsLP = config.shop.ads.provider === 'levelplay';
    const matched = needsLP && d.levelplay?.some((a) => a.appKey === lpApp && a.unit === lpUnit);
    const today = await readLiveOpsDay(d.sql, u.userId, rewardDay(now, config.global.rewardTimezone), now, matched);
    return ok(c, {
      ads: ads.adStatus(
        today,
        needsLP && !today.levelPlayReady
          ? { ...config, shop: { ...config.shop, ads: { ...config.shop.ads, provider: 'none' } } }
          : config,
        u.isGuest,
        now,
      ),
      // whether this phone's store can sell anything; the app shows no way into the store page otherwise
      topUps: topUpsOpen(config) && storeReady(d, clientStore(c.req.header('X-Client-Platform'))),
      clubPass: club.clubStatus(today, config, now),
      weeklySupply: club.supplyStatus(today, config),
      dailyPlays: club.dailyPlaysStatus(today, config, u.userId),
      experience: experience.experienceSettings(config, now),
      // the app offers notifications only while the Owner has them switched on
      push: await pushOffered(d.sql, now),
    });
  });

  // ------------------------------------------------------------ push notifications (ADR 0049)
  r.put('/me/push/device', async (c) => {
    const d = c.get('deps');
    const userId = c.get('user').userId;
    const device = await body(c, PushDeviceZ);
    await rateLimit(d.sql, userId, 'push.device', 20, 3_600_000, d.now());
    await d.sql.begin((tx) => saveDevice(tx, userId, device, d.now()));
    return ok(c, { saved: true });
  });
  // before signing out, so the next player on this phone is not told about somebody else's friends
  r.post('/me/push/device/remove', async (c) => {
    const d = c.get('deps');
    const req = await body(c, PushDeviceZ.pick({ token: true }));
    await dropDevice(d.sql, c.get('user').userId, req.token);
    return ok(c, { removed: true });
  });
  r.post('/me/push/opened', async (c) => {
    const d = c.get('deps');
    const req = await body(c, z.strictObject({ sendId: uuid }));
    await d.sql.begin((tx) => markOpened(tx, c.get('user').userId, req.sendId, d.now()));
    return ok(c, { noted: true });
  });

  r.post('/ads/sessions', async (c) => {
    const req = await body(c, AdStartZ);
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    if (config.shop.ads.provider === 'admob' && !d.admobUnits?.[req.placement]?.length)
      throw new ApiError('FEATURE_UNAVAILABLE', 'no ad unit');
    const needsLP = config.shop.ads.provider === 'levelplay';
    const app = needsLP ? d.levelplay?.find((a) => a.appKey === req.lpApp) : undefined;
    if (needsLP && (!app || !(await levelPlayReady(d.sql))))
      throw new ApiError('FEATURE_UNAVAILABLE', 'LevelPlay not ready');
    await rateLimit(d.sql, c.get('user').userId, 'ads.start', 20, 60000, now);
    return idem(c, `ads.start:${req.placement}`, req, async (tx) => ({
      status: 201,
      body: {
        ...(await ads.startAdSession(tx, config, userCtx(c), req, now)),
        ...(app ? { lpAlias: adAlias(app, userCtx(c).userId), allowedUnits: [app.unit] } : {}),
        ...(config.shop.ads.provider === 'admob' ? { allowedUnits: d.admobUnits?.[req.placement] } : {}),
      },
    }));
  });

  r.get('/ads/sessions/:sessionId', async (c) => {
    const d = c.get('deps');
    const id = sessionIdParam(c);

    const [row] =
      await d.sql`SELECT CASE WHEN status<>'CLAIMED' AND expires_at<=${new Date(d.now())} THEN 'EXPIRED' ELSE status END AS status FROM economy.ad_sessions WHERE method='AD' AND session_id=${id} AND user_id=${c.get('user').userId}`;
    if (!row) throw new ApiError('NOT_FOUND', 'session not found');
    return ok(c, { status: row.status });
  });

  /** Mock provider only (development and preview builds): marks the ad as watched. Refused in staging/production. */
  r.post('/ads/sessions/:sessionId/mock-complete', async (c) => {
    const d = c.get('deps');
    if (d.environment === 'production' || d.environment === 'staging')
      throw new ApiError('FORBIDDEN', 'the mock ad provider is not available here');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now);
    if (config.shop.ads.provider !== 'mock') throw new ApiError('FORBIDDEN', 'the mock ad provider is not enabled');
    const id = sessionIdParam(c);
    const status = await d.sql.begin((tx) => ads.markVerified(tx, id, c.get('user').userId, `mock:${id}`, now, 'mock'));
    return ok(c, { sessionId: id, status });
  });

  r.post('/ads/sessions/:sessionId/claim', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const id = sessionIdParam(c);
    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    return idem(c, `ads.claim:${id}`, { id }, async (tx) => ({
      body: await ads.claimAdSession(tx, config, c.get('user').userId, id, now),
    }));
  });

  r.post('/club/daily', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    return idem(c, 'club.daily', {}, async (tx) => ({
      body: await club.claimPassDaily(tx, config, c.get('user').userId, now),
    }));
  });

  r.post('/supply/claim', async (c) => {
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    return idem(c, 'supply.claim', {}, async (tx) => ({ body: await club.claimSupply(tx, config, userCtx(c), now) }));
  });

  r.post('/daily-plays/claim', async (c) => {
    const req = await body(c, z.strictObject({ plays: z.number().int().min(1).max(20) }));
    const d = c.get('deps');
    const now = d.now();
    const { config } = await loadActiveConfig(d.sql, now, { fresh: true });
    return idem(c, `daily-plays.claim:${req.plays}`, req, async (tx) => ({
      body: await club.claimDailyPlays(tx, config, userCtx(c), req.plays, now),
    }));
  });

  return r;
}
