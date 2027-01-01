/**
 * Player profile lifecycle (plan §05 個人資料, §08, §10). Consumer of config.user (nickname rules) and config.tiers.
 * - A profile row is created lazily on the first authenticated call.
 * - Guests (anonymous Supabase users) get a profile but NO wallet / play credits: formal runs and rewards require
 *   an upgraded account (plan §04.1 訪客). When the same auth user is upgraded (anonymous → linked), the wallet and
 *   credit state are created then — progress stays on the same stable user id.
 */
import { legendCrest, redemptionMailPresent, seasonRewardsPresent } from './schema-caps';
import { legendModes } from './leaderboards';
import type { Sql, TxSql } from '@ka/db';
import { divisionFor, levelForXp, randomCode, tierFor, type Rng } from '@ka/game-engine';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { nameProblem } from '../lib/nickname-filter';
import { rateLimit } from '../lib/ratelimit';
import type { AuthUser } from '../lib/auth';
import { forceEndLock, lockRows } from './activity-lock';
import { claimPending, creditsFrom, ensureCreditState, policyFrom, type CreditFacts } from './credits';
import { recordRealtimeDeletion } from './deletion-realtime-outbox';
import { currentSeason } from './settlement';
import { ensureWallets } from './wallet';

export interface ProfileRow {
  user_id: string;
  is_guest: boolean;
  nickname: string;
  nickname_changed_at: Date | null;
  nickname_free_change: boolean;
  public_alias: string;
  xp_total: number;
  level: number;
  settings: Record<string, unknown>;
  banned_until: Date | null;
  deleted_at: Date | null;
  created_at: Date;
}

/**
 * A deleted account can be restored this long (Owner 2026-12-31, ADR 0050). Then its data is scrubbed (processDeletions)
 * and its sign-in data goes; migration 0073 holds the same age.
 */
export const ACCOUNT_RESTORE_DAYS = 14;
export const ACCOUNT_RESTORE_MS = ACCOUNT_RESTORE_DAYS * 86_400_000;
const RESTORES_PER_DAY = 5;

/** A guest has no way to sign in again, so a guest's data does not wait. */
function restorable(p: { is_guest: boolean; deleted_at: Date }, now: number): boolean {
  return !p.is_guest && now < p.deleted_at.getTime() + ACCOUNT_RESTORE_MS;
}

/** `until`: the end of the time to restore; after it the same sign-in method starts a new account. */
function accountDeleted(p: { is_guest: boolean; deleted_at: Date }, now: number): ApiError {
  return new ApiError('UNAUTHORIZED', 'account deleted', {
    reason: 'ACCOUNT_DELETED',
    until: new Date(p.deleted_at.getTime() + ACCOUNT_RESTORE_MS).toISOString(),
    restorable: restorable(p, now),
  });
}
const isDeleted = (p: ProfileRow): p is ProfileRow & { deleted_at: Date } => p.deleted_at !== null;

/** Create or upgrade the caller's profile. Returns the current row. Throws BANNED / UNAUTHORIZED for blocked accounts. */
export async function ensureProfile(
  sql: Sql,
  cfg: GameConfig,
  user: AuthUser,
  rng: Rng,
  now: number,
): Promise<ProfileRow> {
  const [existing] = await sql<ProfileRow[]>`SELECT * FROM game.profiles WHERE user_id = ${user.userId}`;
  if (existing && !existing.deleted_at && (existing.is_guest === user.isGuest || !existing.is_guest)) return existing;
  if (existing && isDeleted(existing)) throw accountDeleted(existing, now);
  return sql.begin(async (tx) => {
    const suffix = randomCode(rng, 5);
    const [row] = await tx<ProfileRow[]>`
      INSERT INTO game.profiles (user_id, is_guest, nickname, public_alias)
      VALUES (${user.userId}, ${user.isGuest}, ${'玩家' + suffix}, ${'Player-' + suffix})
      ON CONFLICT (user_id) DO UPDATE SET is_guest = game.profiles.is_guest AND EXCLUDED.is_guest
      WHERE game.profiles.deleted_at IS NULL
      RETURNING *`;
    // An account can be tombstoned after the optimistic profile read but before a concurrent link gets the row.
    if (!row) throw new ApiError('UNAUTHORIZED', 'account deleted');
    // guest policy C (Owner 2026-12-11): guests get the same account-bound wallet and play credits. Both inserts are
    // idempotent and the initial grant is keyed by user id, so linking Google/Facebook/Apple to the same identity
    // (or a retry) never grants twice.
    await ensureWallets(tx, user.userId);
    await ensureCreditState(tx, user.userId, policyFrom(cfg), now);
    return row;
  });
}

/**
 * The player behind a sign-in on the website. A sign-in that no player uses gets no account; the empty Supabase Auth
 * user it made is removed again, or the player could no longer link that Google or Apple account in the app.
 */
export async function existingPlayer(sql: Sql, user: AuthUser, now: number): Promise<ProfileRow> {
  const [p] = await sql<ProfileRow[]>`SELECT * FROM game.profiles WHERE user_id = ${user.userId}`;
  if (p && isDeleted(p)) throw accountDeleted(p, now);
  if (p) return p;
  if (await redemptionMailPresent(sql)) await sql`SELECT cleanup.forget_unused_login(${user.userId}::uuid)`;
  throw new ApiError('FORBIDDEN', 'no player uses this sign-in', { check: 'NO_PLAYER' });
}

export function assertActive(p: ProfileRow, now: number) {
  if (isDeleted(p)) throw accountDeleted(p, now);
  if (p.banned_until && p.banned_until.getTime() > now)
    throw new ApiError('BANNED', 'account suspended', { until: p.banned_until.toISOString() });
}

/**
 * Guest policy (Owner 2026-12-11, docs/GUEST_POLICY.md): guests may start formal Classic and Topic Challenge runs, both
 * answer modes, paying play credits and keeping stars, XP, achievements and free rewards like any player. Ranked
 * play is a separate route that stays registered-only.
 */
const GUEST_SOLO_MODES = new Set(['CLASSIC', 'TOPIC']);
export function assertSoloModeAllowed(p: ProfileRow, mode: string) {
  if (p.is_guest && !GUEST_SOLO_MODES.has(mode))
    throw new ApiError('GUEST_NOT_ALLOWED', 'link Google, Facebook or Apple to play this mode');
}

/**
 * Guests created before policy C have no wallet or credit rows yet. Idempotent; the initial credit grant is keyed by
 * user id, so calling it again (retry, reinstall with the same session, account link) never re-grants.
 */
export async function ensureGuestEconomy(sql: Sql, cfg: GameConfig, p: ProfileRow, now: number): Promise<void> {
  if (!p.is_guest) return;
  await sql.begin(async (tx) => {
    const [current] = await tx<{ is_guest: boolean }[]>`
      SELECT is_guest FROM game.profiles WHERE user_id = ${p.user_id} AND deleted_at IS NULL FOR UPDATE
    `;
    if (!current) throw new ApiError('UNAUTHORIZED', 'account deleted');
    if (!current.is_guest) return;
    await ensureWallets(tx, p.user_id);
    await ensureCreditState(tx, p.user_id, policyFrom(cfg), now);
  });
}

export function assertRegistered(p: ProfileRow) {
  if (p.is_guest) throw new ApiError('GUEST_NOT_ALLOWED', 'register to use this feature');
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u;

/** Nickname validation (plan §05 暱稱): NFKC, grapheme length bounds, no control/bidi chars, no abuse, staff names or contacts. */
export function validateNickname(cfg: GameConfig, raw: string): string {
  const name = raw.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (CONTROL.test(name)) throw new ApiError('VALIDATION_FAILED', 'nickname contains invalid characters');
  const len = [...new Intl.Segmenter('zh-TW', { granularity: 'grapheme' }).segment(name)].length;
  if (len < cfg.user.nicknameMin || len > cfg.user.nicknameMax)
    throw new ApiError(
      'VALIDATION_FAILED',
      `nickname must be ${cfg.user.nicknameMin}–${cfg.user.nicknameMax} characters`,
    );
  const problem = nameProblem(name, cfg.user.blockedNameWords);
  if (problem)
    throw new ApiError(
      'VALIDATION_FAILED',
      problem === 'RESERVED' ? 'nickname is reserved' : 'nickname is not allowed',
      {
        reason: `NAME_${problem}`,
      },
    );
  return name;
}

export async function patchSettings(tx: TxSql, userId: string, patch: Record<string, unknown>) {
  const [row] = await tx<{ settings: Record<string, unknown> }[]>`
    UPDATE game.profiles SET settings = settings || ${tx.json(patch as never)}
    WHERE user_id = ${userId} AND deleted_at IS NULL RETURNING settings`;
  if (!row) throw new ApiError('UNAUTHORIZED', 'account unavailable');
  return row.settings;
}

/** GET /v1/me: profile, level progress, wallets, play credits, current-season ratings/tiers. Claims what is waiting. */
export async function meDto(sql: Sql, cfg: GameConfig, p: ProfileRow, now: number) {
  const lvl = levelForXp(cfg.xp, p.xp_total);
  const base = {
    userId: p.user_id,
    isGuest: p.is_guest,
    nickname: p.nickname,
    nicknameFreeChange: p.nickname_free_change,
    publicAlias: p.public_alias,
    xp: { total: p.xp_total, level: lvl.level, intoLevel: lvl.intoLevel, toNext: lvl.toNext },
    settings: p.settings,
    bannedUntil: p.banned_until?.toISOString() ?? null,
  };
  const season = await currentSeason(sql, now);
  const crest = legendCrest(sql, p.user_id, await seasonRewardsPresent(sql));
  const at = new Date(now);
  // Every launch and every finished game reads this page, so its parts come in one round trip.
  const read = async () =>
    (
      await sql<
        {
          wallets: { currency: 'coins' | 'gems'; balance: number; debt: number }[] | null;
          credit: CreditFacts['state'] | null;
          club: boolean;
          waiting: number;
          pending: number;
          counters: Record<string, number> | null;
          crest: string | null;
          ratings:
            | { answer_mode: string; rating: number; wins: number; losses: number; draws: number; games: number }[]
            | null;
        }[]
      >`
      SELECT
        (SELECT json_agg(json_build_object('currency', currency, 'balance', balance, 'debt', debt))
         FROM economy.wallets WHERE user_id = ${p.user_id}) AS wallets,
        (SELECT json_build_object('free_balance', free_balance, 'reserve_balance', reserve_balance,
           'regen_anchor_at', regen_anchor_at, 'regen_policy_version', regen_policy_version, 'regen_policy', regen_policy)
         FROM economy.play_credit_state WHERE user_id = ${p.user_id}) AS credit,
        EXISTS (SELECT 1 FROM economy.club_passes
                WHERE user_id = ${p.user_id} AND status = 'ACTIVE' AND starts_at <= ${at} AND ends_at > ${at}) AS club,
        ${crest} AS crest,e.waiting, e.pending,
        (SELECT json_object_agg(counter, value) FROM economy.daily_counters
         WHERE user_id = ${p.user_id} AND day_key = ${dayKey(now, cfg.global.rewardTimezone)}
           AND counter IN ('chests', 'chest_coins')) AS counters,
        (SELECT json_agg(json_build_object('answer_mode', answer_mode, 'rating', rating, 'wins', wins, 'losses', losses,
           'draws', draws, 'games', games) ORDER BY answer_mode)
         FROM game.ratings WHERE season_id = ${season?.season_id ?? null}::uuid AND user_id = ${p.user_id}) AS ratings
      FROM (SELECT count(*)::int AS waiting, coalesce(sum(amount), 0)::int AS pending
            FROM economy.pending_entitlements WHERE user_id = ${p.user_id} AND claimed_at IS NULL) e`
    )[0]!;
  let r = await read();
  // what waited for a login (a refund, a gift) is claimed here; hardly any login finds something
  if (r.waiting > 0) {
    await sql.begin((tx) => claimPending(tx, p.user_id, policyFrom(cfg), now));
    r = await read();
  }
  const w = { coins: { balance: 0, debt: 0 }, gems: { balance: 0, debt: 0 } };
  for (const x of r.wallets ?? []) w[x.currency] = { balance: x.balance, debt: x.debt };
  const credits = r.credit
    ? await creditsFrom(
        sql,
        { club: r.club, state: r.credit, pending: r.pending },
        policyFrom(cfg),
        now,
        cfg.credits.entryCost.CLASSIC,
      )
    : null;
  // read-only view of today's milestone counters (Taipei day) for the sticker card; awarding uses rewards.ts
  const counter = (k: string) => Number(r.counters?.[k] ?? 0);
  const ratings = r.ratings ?? [];
  const legends = await legendModes(sql, cfg.tiers, season?.season_id, p.user_id, ratings);
  return {
    ...base,
    wallet: { coins: w.coins.balance, gems: w.gems.balance, coinsDebt: w.coins.debt, gemsDebt: w.gems.debt },
    credits,
    milestones: {
      today: { count: counter('chests'), stickers: counter('chest_coins') },
      caps: { count: cfg.rewards.dailyChests, stickers: cfg.rewards.dailyChestCoins },
    },
    ...(r.crest ? { legendSeason: r.crest } : {}),
    rankedSeason: season ? { name: season.name, endsAt: season.ends_at.toISOString() } : null,
    ratings: ratings.map((r) => ({
      answerMode: r.answer_mode,
      rating: r.rating,
      tier: legends.has(r.answer_mode) ? ('LEGEND' as const) : tierFor(cfg.tiers, r.rating),
      division: divisionFor(cfg.tiers, r.rating),
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      games: r.games,
    })),
  };
}

/**
 * Account deletion (plan §10, App Store 5.1.1(v)): the account is off at once; a job anonymises its personal data when it
 * can no longer be restored. Ledgers keep pseudonymous ids.
 */
export async function requestDeletion(tx: TxSql, userId: string, now: number) {
  // nickname, settings and showcase stay in the row for a restore; every page leaves out a profile with deleted_at
  const [deleted] = await tx<{ is_guest: boolean }[]>`
    UPDATE game.profiles SET deleted_at = ${new Date(now)} WHERE user_id = ${userId} AND deleted_at IS NULL RETURNING is_guest`;
  if (!deleted) return { status: 'PENDING' as const, restoreUntil: null };
  await tx`INSERT INTO ops.account_deletion_jobs (user_id, status) VALUES (${userId}, 'PENDING') ON CONFLICT DO NOTHING`;
  const [locked] = await lockRows(tx, [userId]);
  await recordRealtimeDeletion(tx, locked, now);
  await forceEndLock(tx, userId, 'account deleted', 'player', now);
  await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op) VALUES ('player', ${userId}, 'TOMBSTONE')`;
  return {
    status: 'PENDING' as const,
    restoreUntil: deleted.is_guest ? null : new Date(now + ACCOUNT_RESTORE_MS).toISOString(),
  };
}

/**
 * Takes a deletion back within ACCOUNT_RESTORE_DAYS. Locks the profile before the job, like processDeletions, so the
 * scrub and the restore never both happen.
 */
export async function restoreAccount(tx: TxSql, userId: string, now: number) {
  const [p] = await tx<ProfileRow[]>`SELECT * FROM game.profiles WHERE user_id = ${userId} FOR UPDATE`;
  if (!p) throw new ApiError('NOT_FOUND', 'no such account');
  if (!isDeleted(p)) return { restored: true as const }; // a repeated request
  // every deletion sends a mail, so this also bounds the mail one account can cause
  await rateLimit(tx, userId, 'account.restore', RESTORES_PER_DAY, 86_400_000, now);
  const gone = restorable(p, now)
    ? await tx`DELETE FROM ops.account_deletion_jobs WHERE user_id = ${userId} AND status = 'PENDING' RETURNING user_id`
    : [];
  if (!gone.length) throw accountDeleted(p, now);
  await tx`UPDATE game.profiles SET deleted_at = NULL WHERE user_id = ${userId}`;
  await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload)
           VALUES ('player', ${userId}, 'UPSERT', ${tx.json({ nickname: p.nickname })})`;
  return { restored: true as const };
}
