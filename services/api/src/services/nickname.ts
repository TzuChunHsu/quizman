/**
 * Direct paid nickname change (V7 §9). No rename tickets: the player taps the pencil beside their name, sees whether the
 * change is free or what it costs, and confirms. Everything that decides the outcome is on the server:
 *
 * - eligibility, price, currency, discount and free campaign come from the active config (config.user);
 * - the first `freeNicknameChanges` changes are free (an admin forced reset gives one free change back);
 * - a paid change needs the quote the player saw (price, currency, expiry): a different price or an expired quote is
 *   refused, never silently charged;
 * - the name is normalized and validated before any charge, so an invalid name or a no-op change charges nothing and
 *   does not use a free change;
 * - the debit (economy.ledger, source NICKNAME_CHANGE) and the profile update commit in one transaction, under the
 *   profile row lock and the route's Idempotency-Key, so a retry or a double tap charges once;
 * - guests may use their free change; paying needs a linked account (guest policy: buying requires SSO);
 * - game.nickname_changes records the kind and price, never the nickname text.
 *
 * With flags.paidRename off, or before migration 0052, the V6 rule stays: one free change, then a free change after
 * the cooldown.
 */
import type { AnySql, TxSql } from '@ka/db';
import { ApiError, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import type { ProfileRow } from './profiles';
import { changeNickname, validateNickname } from './profiles';
import { v7LiveOpsAvailable } from './schema-caps';
import { balances, debit } from './wallet';

export const RENAME_QUOTE_MS = 5 * 60_000;
export const NICKNAME_SOURCE = 'NICKNAME_CHANGE';

export interface RenameTerms {
  price: number;
  currency: 'coins' | 'gems';
  /** a free campaign (config user.freeRenameUntil) is running */
  campaign: boolean;
}

/** The price of one paid change now, after the configured discount; 0 during a free campaign. */
export function renameTerms(cfg: GameConfig, now: number): RenameTerms {
  const until = cfg.user.freeRenameUntil ? Date.parse(cfg.user.freeRenameUntil) : NaN;
  const currency = cfg.user.nicknameChangeCurrency;
  if (Number.isFinite(until) && now < until) return { price: 0, currency, campaign: true };
  const discounted = Math.ceil((cfg.user.nicknameChangePrice * (100 - cfg.user.nicknameDiscountPct)) / 100);
  return { price: Math.max(1, discounted), currency, campaign: false };
}

interface Counts {
  free: number;
  paid: number;
  resets: number;
}

async function counts(sql: AnySql, userId: string): Promise<Counts> {
  const rows = await sql<{ kind: string; n: number }[]>`
    SELECT kind, count(*)::int AS n FROM game.nickname_changes WHERE user_id = ${userId} GROUP BY kind`;
  const n = (k: string) => rows.find((r) => r.kind === k)?.n ?? 0;
  return { free: n('FREE'), paid: n('PAID'), resets: n('ADMIN_RESET') };
}

/** Free changes left: the allowance plus admin resets, minus free changes used (a pre-V7 change counts as one). */
export function freeLeft(
  cfg: GameConfig,
  p: Pick<ProfileRow, 'nickname_free_change' | 'nickname_changed_at'>,
  c: Counts,
): number {
  const legacyUsed = c.free === 0 && c.paid === 0 && !p.nickname_free_change && p.nickname_changed_at ? 1 : 0;
  return Math.max(0, cfg.user.freeNicknameChanges + c.resets - c.free - legacyUsed);
}

export interface RenameQuoteDto {
  /** V7 paid rename is on for this release and this database */
  enabled: boolean;
  free: boolean;
  freeLeft: number;
  price: number;
  currency: 'coins' | 'gems';
  balance: number;
  resultingBalance: number;
  affordable: boolean;
  /** a paid change is refused until then (ISO), null when none applies */
  cooldownUntil: string | null;
  expiresAt: string;
  guestMustLink: boolean;
  nicknameMin: number;
  nicknameMax: number;
}

/** What the rename sheet shows. Read-only; the confirmation checks everything again. */
export async function renameQuote(sql: AnySql, cfg: GameConfig, p: ProfileRow, now: number): Promise<RenameQuoteDto> {
  const base = { nicknameMin: cfg.user.nicknameMin, nicknameMax: cfg.user.nicknameMax };
  const enabled = cfg.flags.paidRename && (await v7LiveOpsAvailable(sql));
  if (!enabled) {
    // V6 rule: free once, then free after the cooldown
    const cooling =
      !p.nickname_free_change &&
      p.nickname_changed_at &&
      now - p.nickname_changed_at.getTime() < cfg.user.nicknameChangeCooldownMs;
    return {
      ...base,
      enabled: false,
      free: true,
      freeLeft: p.nickname_free_change ? 1 : 0,
      price: 0,
      currency: cfg.user.nicknameChangeCurrency,
      balance: 0,
      resultingBalance: 0,
      affordable: true,
      cooldownUntil: cooling
        ? new Date(p.nickname_changed_at!.getTime() + cfg.user.nicknameChangeCooldownMs).toISOString()
        : null,
      expiresAt: new Date(now + RENAME_QUOTE_MS).toISOString(),
      guestMustLink: false,
    };
  }
  const left = freeLeft(cfg, p, await counts(sql, p.user_id));
  const terms = renameTerms(cfg, now);
  const free = left > 0 || terms.price === 0;
  const w = await balances(sql, p.user_id);
  const balance = w[terms.currency].balance;
  const price = free ? 0 : terms.price;
  const cooling =
    !free && p.nickname_changed_at && now - p.nickname_changed_at.getTime() < cfg.user.nicknameChangeCooldownMs;
  return {
    ...base,
    enabled: true,
    free,
    freeLeft: left,
    price,
    currency: terms.currency,
    balance,
    resultingBalance: balance - price,
    affordable: balance >= price && w[terms.currency].debt === 0,
    cooldownUntil: cooling
      ? new Date(p.nickname_changed_at!.getTime() + cfg.user.nicknameChangeCooldownMs).toISOString()
      : null,
    expiresAt: new Date(now + RENAME_QUOTE_MS).toISOString(),
    guestMustLink: !free && p.is_guest,
  };
}

export interface RenameExpect {
  price: number;
  currency: 'coins' | 'gems';
  expiresAt: string;
}

/**
 * Change the nickname under the V7 rules, or the V6 rule when V7 is off. Call inside a transaction under the route's
 * Idempotency-Key.
 */
export async function renameNickname(
  tx: TxSql,
  cfg: GameConfig,
  userId: string,
  raw: string,
  now: number,
  opts: { idempotencyKey?: string | null; expect?: RenameExpect | undefined },
): Promise<{ nickname: string; kind: 'FREE' | 'PAID' | 'LEGACY'; charged: number; currency?: string }> {
  if (!cfg.flags.paidRename || !(await v7LiveOpsAvailable(tx))) {
    const r = await changeNickname(tx, cfg, userId, raw, now);
    return { ...r, kind: 'LEGACY', charged: 0 };
  }
  // invalid names are refused before anything is read or charged
  const name = validateNickname(cfg, raw);
  const [p] = await tx<ProfileRow[]>`SELECT * FROM game.profiles WHERE user_id = ${userId} FOR UPDATE`;
  if (!p) throw new ApiError('NOT_FOUND', 'profile not found');
  if (p.deleted_at) throw new ApiError('UNAUTHORIZED', 'account deleted');
  if (name === p.nickname) throw new ApiError('VALIDATION_FAILED', 'the new nickname is the same as the current one');
  const left = freeLeft(cfg, p, await counts(tx, userId));
  const terms = renameTerms(cfg, now);
  const changeId = newId();
  const key = opts.idempotencyKey ?? null;
  let kind: 'FREE' | 'PAID' = 'FREE';
  let charged = 0;
  if (left <= 0 && terms.price > 0) {
    if (p.is_guest)
      throw new ApiError('GUEST_NOT_ALLOWED', 'link Google, Facebook or Apple to pay for a nickname change');
    if (p.nickname_changed_at && now - p.nickname_changed_at.getTime() < cfg.user.nicknameChangeCooldownMs)
      throw new ApiError('RATE_LIMITED', 'nickname was changed recently', {
        retryAt: new Date(p.nickname_changed_at.getTime() + cfg.user.nicknameChangeCooldownMs).toISOString(),
      });
    const e = opts.expect;
    if (!e) throw new ApiError('PRICE_CHANGED', 'this change costs currency; confirm the shown price', { ...terms });
    if (!Number.isFinite(Date.parse(e.expiresAt)) || now > Date.parse(e.expiresAt))
      throw new ApiError('QUOTE_EXPIRED', 'the price shown has expired; check it again');
    if (e.price !== terms.price || e.currency !== terms.currency)
      throw new ApiError('PRICE_CHANGED', 'the price changed since it was shown', { ...terms });
    await debit(tx, userId, terms.currency, terms.price, {
      sourceType: NICKNAME_SOURCE,
      sourceId: changeId,
      transactionGroup: changeId,
    });
    kind = 'PAID';
    charged = terms.price;
  }
  await tx`
    INSERT INTO game.nickname_changes (change_id, user_id, kind, currency, price, idempotency_key)
    VALUES (${changeId}, ${userId}, ${kind}, ${kind === 'PAID' ? terms.currency : null}, ${charged}, ${key})`;
  await tx`UPDATE game.profiles SET nickname = ${name}, nickname_changed_at = ${new Date(now)}, nickname_free_change = false WHERE user_id = ${userId}`;
  await tx`INSERT INTO ops.projection_outbox (entity, entity_id, op, payload) VALUES ('player', ${userId}, 'UPSERT', ${tx.json({ nickname: name })})`;
  return { nickname: name, kind, charged, ...(kind === 'PAID' ? { currency: terms.currency } : {}) };
}

/** An admin forced reset gives the player one free change back and charges nothing (V7 §9). */
export async function recordAdminReset(tx: TxSql, userId: string): Promise<void> {
  if (!(await v7LiveOpsAvailable(tx))) return;
  await tx`INSERT INTO game.nickname_changes (change_id, user_id, kind) VALUES (${newId()}, ${userId}, 'ADMIN_RESET')`;
}
