/**
 * 靈感 (Sparks, internal: play credits) transactions (plan §04.3, §19.4; T02B-V13-01/02, T03-V141-01).
 * Consumer of config.credits. All math is in @ka/game-engine/credits (pure); this module locks rows,
 * persists state, and writes the play-credit ledger + lots in the SAME transaction.
 */
import type { AnySql, Sql, TxSql } from '@ka/db';
import {
  InsufficientCreditError,
  accrue,
  canAddReserve,
  migrateThrough,
  type PolicyChange,
  project,
  refund as refundCredits,
  spend,
  type CreditPolicy,
  type CreditState,
} from '@ka/game-engine';
import { ApiError, dayKey, type GameConfig } from '@ka/shared';
import { newId } from '../lib/ids';
import { addCounter, readCounter } from './counters';

import { debit } from './wallet';

/** A policy as read from config, plus the club-pass cap bonus that applies to pass holders only. */
export type ServerCreditPolicy = CreditPolicy & { clubCapBonus?: number };

export function policyFrom(cfg: GameConfig): ServerCreditPolicy {
  const c = cfg.credits;
  return {
    version: c.version,
    freeCap: c.freeCap,
    initial: c.initial,
    regenAmount: c.regenAmount,
    regenIntervalMs: c.regenIntervalMs,
    reserveCap: c.reserveCap,
    // policy history rows (policyChangesSince) carry only the credits group, hence the optional reads
    clubCapBonus: cfg.flags?.clubPass ? (cfg.shop?.clubPass?.sparksCapBonus ?? 0) : 0,
  };
}

/** The pass-holder variant: natural cap raised by the bonus, its own version so moving in and out is a migration. */
export function clubPolicy(base: CreditPolicy, bonus: number): CreditPolicy {
  return { ...base, version: `${base.version}+club${bonus}`, freeCap: base.freeCap + bonus };
}

/**
 * The policy in force for this player now: the club variant while they hold an active QuizMan 俱樂部月卡, otherwise the
 * base policy. Every exported function resolves it first, so all callers agree and a player never flips between
 * versions within one request. Idempotent: the result carries no bonus, so resolving it again changes nothing.
 */
export async function effectivePolicy(
  sql: Sql | TxSql,
  userId: string,
  policy: ServerCreditPolicy,
  now: number,
): Promise<CreditPolicy> {
  const { clubCapBonus, ...base } = policy;
  if (!clubCapBonus) return base;

  const [p] = await sql`
    SELECT 1 FROM economy.club_passes
    WHERE user_id = ${userId} AND status = 'ACTIVE' AND starts_at <= ${new Date(now)} AND ends_at > ${new Date(now)}
    LIMIT 1`;
  return p ? clubPolicy(base, clubCapBonus) : base;
}

interface Row {
  free_balance: number;
  reserve_balance: number;
  regen_anchor_at: Date;
  regen_policy_version: string;
  regen_policy: CreditPolicy;
}

const toState = (r: Row): CreditState => ({
  freeBalance: r.free_balance,
  reserveBalance: r.reserve_balance,
  regenAnchorAt: r.regen_anchor_at.getTime(),
});

async function writeLedger(
  tx: TxSql,
  userId: string,
  e: {
    sourceType: string;
    sourceId: string;
    componentId?: string;
    freeDelta: number;
    reserveDelta: number;
    after: CreditState;
    policy: CreditPolicy;
    group: string;
  },
) {
  if (e.freeDelta === 0 && e.reserveDelta === 0) return;
  await tx`
    INSERT INTO economy.play_credit_ledger (user_id, source_type, source_id, component_id, free_delta, reserve_delta, free_after, reserve_after, config_version, transaction_group)
    VALUES (${userId}, ${e.sourceType}, ${e.sourceId}, ${e.componentId ?? ''}, ${e.freeDelta}, ${e.reserveDelta}, ${e.after.freeBalance}, ${e.after.reserveBalance}, ${e.policy.version}, ${e.group})
    ON CONFLICT (source_type, source_id, user_id, component_id) DO NOTHING`;
}

async function persist(tx: TxSql, userId: string, s: CreditState, policy: CreditPolicy) {
  await tx`
    UPDATE economy.play_credit_state
    SET free_balance = ${s.freeBalance}, reserve_balance = ${s.reserveBalance}, regen_anchor_at = ${new Date(s.regenAnchorAt)},
        regen_policy_version = ${policy.version}, regen_policy = ${tx.json(policy as never)}, revision = revision + 1
    WHERE user_id = ${userId}`;
}

/** The policy's initial grant (20 under credit-v2) only for a real (non-guest) account, exactly once (unique ledger source). */
export async function ensureCreditState(tx: TxSql, userId: string, policy: CreditPolicy, now: number): Promise<void> {
  policy = await effectivePolicy(tx, userId, policy, now);
  const inserted = await tx`
    INSERT INTO economy.play_credit_state (user_id, free_balance, reserve_balance, regen_anchor_at, regen_policy_version, regen_policy)
    VALUES (${userId}, ${policy.initial}, 0, ${new Date(now)}, ${policy.version}, ${tx.json(policy as never)})
    ON CONFLICT DO NOTHING RETURNING user_id`;
  if (inserted.length && policy.initial > 0) {
    await writeLedger(tx, userId, {
      sourceType: 'INITIAL_GRANT',
      sourceId: userId,
      freeDelta: policy.initial,
      reserveDelta: 0,
      after: { freeBalance: policy.initial, reserveBalance: 0, regenAnchorAt: now },
      policy,
      group: newId(),
    });
  }
}

/**
 * Credit policies that took effect after `since` (KI-REV-08), read from the release activation history in order.
 * Only releases whose credits policy differs from the one before them matter; bounded to the latest 50 activations.
 */
async function policyChangesSince(sql: Sql | TxSql, since: number, now: number): Promise<PolicyChange[]> {
  const rows = await sql<{ at: Date; credits: GameConfig['credits'] | null }[]>`
    SELECT at, credits FROM (
      SELECT h.created_at AS at, r.config -> 'credits' AS credits, h.id
      FROM content.active_release_history h JOIN content.releases r ON r.release_id = h.to_release
      WHERE h.created_at > ${new Date(since)} AND h.created_at <= ${new Date(now)}
      ORDER BY h.id DESC LIMIT 50
    ) t ORDER BY id`;
  return rows
    .filter((r) => r.credits)
    .map((r) => ({ at: r.at.getTime(), policy: policyFrom({ credits: r.credits } as GameConfig) }));
}

async function migrated(sql: Sql | TxSql, row: Row, policy: CreditPolicy, now: number): Promise<CreditState> {
  const s = toState(row);
  if (row.regen_policy_version === policy.version) return s;
  const changes = await policyChangesSince(sql, s.regenAnchorAt, now);
  return migrateThrough(row.regen_policy, policy, changes, s, now);
}

/** Lock the player's credit row, migrate policy if needed, materialize regen (with an audit ledger row). */
export async function lockAndAccrue(
  tx: TxSql,
  userId: string,
  policy: CreditPolicy,
  now: number,
): Promise<CreditState> {
  policy = await effectivePolicy(tx, userId, policy, now);
  const [row] = await tx<
    Row[]
  >`SELECT free_balance, reserve_balance, regen_anchor_at, regen_policy_version, regen_policy FROM economy.play_credit_state WHERE user_id = ${userId} FOR UPDATE`;
  if (!row) throw new ApiError('GUEST_NOT_ALLOWED', 'play credits require a registered account');
  const s = await migrated(tx, row, policy, now);
  const r = accrue(policy, s, now);
  // regeneration under earlier policies (migration) and under the current one, as one audited ledger row
  const regen = r.state.freeBalance - row.free_balance;
  const policyChanged = row.regen_policy_version !== policy.version;
  if (regen > 0) {
    await writeLedger(tx, userId, {
      sourceType: 'REGEN',
      sourceId: `${userId}:${row.regen_anchor_at.getTime()}`,
      componentId: policyChanged ? `policy:${policy.version}` : '',
      freeDelta: regen,
      reserveDelta: 0,
      after: r.state,
      policy,
      group: newId(),
    });
  }
  if (regen > 0 || policyChanged || r.state.regenAnchorAt !== row.regen_anchor_at.getTime())
    await persist(tx, userId, r.state, policy);
  return r.state;
}

/** FIFO consumption of reserve lots; returns allocations for refunds/audit. */
async function consumeLots(
  tx: TxSql,
  userId: string,
  amount: number,
): Promise<{ lotId: string; source: string; amount: number }[]> {
  if (amount <= 0) return [];
  const lots = await tx<{ lot_id: string; source: string; remaining: number }[]>`
    SELECT lot_id, source, remaining FROM economy.play_credit_lots WHERE user_id = ${userId} AND remaining > 0 ORDER BY created_at, lot_id FOR UPDATE`;
  const out: { lotId: string; source: string; amount: number }[] = [];
  let left = amount;
  for (const l of lots) {
    if (left <= 0) break;
    const take = Math.min(left, l.remaining);
    await tx`UPDATE economy.play_credit_lots SET remaining = remaining - ${take} WHERE lot_id = ${l.lot_id}`;
    out.push({ lotId: l.lot_id, source: l.source, amount: take });
    left -= take;
  }
  if (left > 0) out.push({ lotId: 'untracked', source: 'LEGACY', amount: left });
  return out;
}

async function addLot(tx: TxSql, userId: string, source: string, originId: string, amount: number) {
  await tx`INSERT INTO economy.play_credit_lots (user_id, source, origin_transaction_id, original, remaining) VALUES (${userId}, ${source}, ${originId}, ${amount}, ${amount}) ON CONFLICT (source, origin_transaction_id) DO NOTHING`;
}

/** Entry spend for a run (free first, then reserve FIFO). Throws INSUFFICIENT_PLAY_CREDIT with wait time. */
export async function spendForEntry(
  tx: TxSql,
  userId: string,
  policy: CreditPolicy,
  cost: number,
  runId: string,
  quoteId: string,
  now: number,
) {
  policy = await effectivePolicy(tx, userId, policy, now);
  const s = await lockAndAccrue(tx, userId, policy, now);
  let r;
  try {
    r = spend(policy, s, cost, now);
  } catch (e) {
    if (e instanceof InsufficientCreditError) {
      throw new ApiError('INSUFFICIENT_PLAY_CREDIT', 'not enough play credits', {
        nextCreditAt: e.nextCreditAt ? new Date(e.nextCreditAt).toISOString() : null,
      });
    }
    throw e;
  }
  const allocations = [
    ...(r.freeSpent ? [{ lotId: 'free', source: 'FREE_SLOT', amount: r.freeSpent }] : []),
    ...(await consumeLots(tx, userId, r.reserveSpent)),
  ];
  await persist(tx, userId, r.state, policy);
  await writeLedger(tx, userId, {
    sourceType: 'ENTRY',
    sourceId: runId,
    freeDelta: -r.freeSpent,
    reserveDelta: -r.reserveSpent,
    after: r.state,
    policy,
    group: newId(),
  });
  await tx`
    INSERT INTO economy.entry_spends (run_id, quote_id, user_id, free_spent, reserve_spent, source_allocations)
    VALUES (${runId}, ${quoteId}, ${userId}, ${r.freeSpent}, ${r.reserveSpent}, ${tx.json(allocations as never)})`;
  return { freeSpent: r.freeSpent, reserveSpent: r.reserveSpent, state: r.state };
}

/** One-time refund of an entry to its original sources (cancel before first reveal / incident). */
export async function refundEntry(
  tx: TxSql,
  userId: string,
  policy: CreditPolicy,
  runId: string,
  reason: string,
  now: number,
) {
  policy = await effectivePolicy(tx, userId, policy, now);
  const [spendRow] = await tx<
    {
      free_spent: number;
      reserve_spent: number;
      refunded_at: Date | null;
      source_allocations: { lotId: string; amount: number }[];
    }[]
  >`
    SELECT free_spent, reserve_spent, refunded_at, source_allocations FROM economy.entry_spends WHERE run_id = ${runId} FOR UPDATE`;
  if (!spendRow) return null;
  if (spendRow.refunded_at) throw new ApiError('REFUND_ALREADY_APPLIED', 'entry already refunded');
  const s = await lockAndAccrue(tx, userId, policy, now);
  const r = refundCredits(policy, s, spendRow.free_spent, spendRow.reserve_spent, now);
  for (const a of spendRow.source_allocations) {
    if (a.lotId !== 'free' && a.lotId !== 'untracked')
      await tx`UPDATE economy.play_credit_lots SET remaining = remaining + ${a.amount} WHERE lot_id = ${a.lotId}`;
  }
  if (r.overflowToReserve > 0) await addLot(tx, userId, 'REFUND', `${runId}:overflow`, r.overflowToReserve);
  await persist(tx, userId, r.state, policy);
  await writeLedger(tx, userId, {
    sourceType: 'ENTRY_REFUND',
    sourceId: runId,
    freeDelta: r.freeRefunded,
    reserveDelta: spendRow.reserve_spent + r.overflowToReserve,
    after: r.state,
    policy,
    group: newId(),
  });
  await tx`UPDATE economy.entry_spends SET refunded_at = ${new Date(now)}, refund_reason = ${reason} WHERE run_id = ${runId}`;
  return r.state;
}

/**
 * Non-purchase grant (compensation, first-3★ refill). Goes to free slots up to cap, then reserve up to cap,
 * otherwise becomes a persisted pending entitlement — never silently lost or capped away.
 */
export async function grantCredits(
  tx: TxSql,
  userId: string,
  policy: CreditPolicy,
  amount: number,
  src: { sourceType: string; sourceId: string; lotSource: 'COMPENSATION' | 'THREE_STAR_REFILL' | 'FREE_GRANT' },
  now: number,
): Promise<{ toFree: number; toReserve: number; pending: number }> {
  policy = await effectivePolicy(tx, userId, policy, now);
  const dup =
    await tx`SELECT 1 FROM economy.play_credit_ledger WHERE source_type = ${src.sourceType} AND source_id = ${src.sourceId} AND user_id = ${userId}
                       UNION ALL SELECT 1 FROM economy.pending_entitlements WHERE source_type = ${src.sourceType} AND source_id = ${src.sourceId}`;
  if (dup.length) return { toFree: 0, toReserve: 0, pending: 0 };
  const s = await lockAndAccrue(tx, userId, policy, now);
  const toFree = Math.min(amount, Math.max(0, policy.freeCap - s.freeBalance));
  const toReserve = Math.min(amount - toFree, Math.max(0, policy.reserveCap - s.reserveBalance));
  const pending = amount - toFree - toReserve;
  const next: CreditState = {
    freeBalance: s.freeBalance + toFree,
    reserveBalance: s.reserveBalance + toReserve,
    regenAnchorAt: s.freeBalance + toFree >= policy.freeCap ? Math.max(now, s.regenAnchorAt) : s.regenAnchorAt,
  };
  if (toFree || toReserve) {
    await persist(tx, userId, next, policy);
    if (toReserve) await addLot(tx, userId, src.lotSource, src.sourceId, toReserve);
    await writeLedger(tx, userId, {
      sourceType: src.sourceType,
      sourceId: src.sourceId,
      freeDelta: toFree,
      reserveDelta: toReserve,
      after: next,
      policy,
      group: newId(),
    });
  }
  if (pending > 0) {
    await tx`INSERT INTO economy.pending_entitlements (user_id, kind, amount, source_type, source_id) VALUES (${userId}, 'PLAY_CREDIT', ${pending}, ${src.sourceType}, ${src.sourceId})`;
  }
  return { toFree, toReserve, pending };
}

/** Claim pending entitlements when space exists (called on credit reads/opens). */
export async function claimPending(tx: TxSql, userId: string, policy: CreditPolicy, now: number) {
  policy = await effectivePolicy(tx, userId, policy, now);
  const pend = await tx<{ entitlement_id: string; amount: number; source_type: string; source_id: string }[]>`
    SELECT entitlement_id, amount, source_type, source_id FROM economy.pending_entitlements
    WHERE user_id = ${userId} AND claimed_at IS NULL ORDER BY created_at FOR UPDATE`;
  for (const p of pend) {
    const s = await lockAndAccrue(tx, userId, policy, now);
    const room = Math.max(0, policy.reserveCap - s.reserveBalance);
    if (room < p.amount) break;
    const next = { ...s, reserveBalance: s.reserveBalance + p.amount };
    await persist(tx, userId, next, policy);
    await addLot(tx, userId, 'COMPENSATION', `pending:${p.entitlement_id}`, p.amount);
    await writeLedger(tx, userId, {
      sourceType: 'PENDING_CLAIM',
      sourceId: p.entitlement_id,
      freeDelta: 0,
      reserveDelta: p.amount,
      after: next,
      policy,
      group: newId(),
    });
    await tx`UPDATE economy.pending_entitlements SET claimed_at = ${new Date(now)} WHERE entitlement_id = ${p.entitlement_id}`;
  }
}

/** Claims what is waiting for the player. Almost always nothing is, and then this is one read and no transaction. */
export async function claimAnyPending(sql: Sql, userId: string, policy: CreditPolicy, now: number): Promise<void> {
  const waiting = await sql`
    SELECT 1 FROM economy.pending_entitlements WHERE user_id = ${userId} AND claimed_at IS NULL LIMIT 1`;
  if (waiting.length) await sql.begin((tx) => claimPending(tx, userId, policy, now));
}

/** The credit rows of a page that reads more than the credits (services/profiles.ts). */
export interface CreditFacts {
  club: boolean;
  state: Omit<Row, 'regen_anchor_at'> & { regen_anchor_at: Date | string };
  pending: number;
}

export async function creditProjection(
  sql: Sql,
  userId: string,
  policy: CreditPolicy,
  now: number,
  entryCost = 1,
): Promise<ReturnType<typeof creditDto> | null> {
  policy = await effectivePolicy(sql, userId, policy, now);
  const [row] = await sql<
    Row[]
  >`SELECT free_balance, reserve_balance, regen_anchor_at, regen_policy_version, regen_policy FROM economy.play_credit_state WHERE user_id = ${userId}`;
  if (!row) return null;
  const s = await migrated(sql, row, policy, now);
  const [pending] = await sql<
    { n: number }[]
  >`SELECT coalesce(sum(amount), 0)::int AS n FROM economy.pending_entitlements WHERE user_id = ${userId} AND claimed_at IS NULL`;
  return creditDto(policy, s, now, entryCost, pending?.n ?? 0);
}

/** creditProjection() from rows the caller has read already. */
export async function creditsFrom(
  sql: Sql,
  facts: CreditFacts,
  policy: ServerCreditPolicy,
  now: number,
  entryCost: number,
) {
  const { clubCapBonus, ...base } = policy;
  const mine = facts.club && clubCapBonus ? clubPolicy(base, clubCapBonus) : base;
  const row = { ...facts.state, regen_anchor_at: new Date(facts.state.regen_anchor_at) };
  return creditDto(mine, await migrated(sql, row, mine, now), now, entryCost, facts.pending);
}

function creditDto(policy: CreditPolicy, s: CreditState, now: number, entryCost: number, pending: number) {
  const p = project(policy, s, now, entryCost);
  const iso = (x: number | null) => (x === null ? null : new Date(x).toISOString());
  return {
    serverNow: new Date(now).toISOString(),
    free: p.freeBalance,
    reserve: p.reserveBalance,
    freeCap: p.freeCap,
    reserveCap: p.reserveCap,
    nextCreditAt: iso(p.nextCreditAt),
    nextEntryAt: iso(p.nextEntryAt),
    fullAt: iso(p.fullAt),
    pendingEntitlements: pending,
    configVersion: p.policyVersion,
  };
}

// ---------------- exchange (coins/gems → reserve) ----------------

/** The exchange offers with how often each can still be taken today. */
export async function withLeftToday<T extends { id: string; perDay: number }>(
  sql: AnySql,
  userId: string,
  day: string,
  offers: readonly T[],
): Promise<(T & { leftToday: number })[]> {
  const rows = offers.length
    ? await sql<{ counter: string; value: number }[]>`
        SELECT counter, value FROM economy.daily_counters
        WHERE user_id = ${userId} AND day_key = ${day} AND counter = ANY(${offers.map((o) => `exchange:${o.id}`)}::text[])`
    : [];
  const used = new Map(rows.map((r) => [r.counter, Number(r.value)]));
  return offers.map((o) => ({ ...o, leftToday: Math.max(0, o.perDay - (used.get(`exchange:${o.id}`) ?? 0)) }));
}

export async function exchangeQuote(
  sql: Sql,
  cfg: GameConfig,
  configHash: string,
  userId: string,
  offerId: string,
  now: number,
  guest = false,
  quantity = 1,
) {
  const offer = cfg.credits.exchangeOffers.find((o) => o.id === offerId);
  if (!offer) throw new ApiError('NOT_FOUND', 'offer not found');
  // guests exchange 柯基幣 only (guest policy rule 2); the quote binds the currency for the exchange
  if (guest && offer.currency !== 'coins')
    throw new ApiError('GUEST_NOT_ALLOWED', 'link Google, Facebook or Apple to use 汪鑽');
  const quoteId = newId();
  const expiresAt = new Date(now + cfg.shop.quoteTtlMs);
  await sql`
    INSERT INTO economy.credit_exchange_quotes (quote_id, user_id, offer_id, currency, price, credits, config_hash, expires_at)
    VALUES (${quoteId}, ${userId}, ${offer.id}, ${offer.currency}, ${offer.price * quantity}, ${offer.credits * quantity}, ${configHash}, ${expiresAt})`;
  const dk = dayKey(now, cfg.global.rewardTimezone);
  const [used] = await sql<
    { value: number }[]
  >`SELECT value FROM economy.daily_counters WHERE user_id = ${userId} AND day_key = ${dk} AND counter = ${'exchange:' + offer.id}`;
  return {
    quoteId,
    offerId: offer.id,
    currency: offer.currency,
    quantity,
    price: offer.price * quantity,
    credits: offer.credits * quantity,
    expiresAt: expiresAt.toISOString(),
    remainingToday: Math.max(0, offer.perDay - (used?.value ?? 0)),
  };
}

export async function executeExchange(tx: TxSql, cfg: GameConfig, userId: string, quoteId: string, now: number) {
  const [q] = await tx<
    {
      user_id: string;
      offer_id: string;
      currency: 'coins' | 'gems';
      price: number;
      credits: number;
      expires_at: Date;
      used_at: Date | null;
    }[]
  >`
    SELECT user_id, offer_id, currency, price, credits, expires_at, used_at FROM economy.credit_exchange_quotes WHERE quote_id = ${quoteId} FOR UPDATE`;
  if (!q || q.user_id !== userId) throw new ApiError('NOT_FOUND', 'quote not found');
  if (q.used_at) throw new ApiError('CONFLICT', 'quote already used');
  if (q.expires_at.getTime() < now) throw new ApiError('QUOTE_EXPIRED', 'quote expired');
  const offer = cfg.credits.exchangeOffers.find((o) => o.id === q.offer_id);
  const quantity = offer ? q.credits / offer.credits : 0;
  if (!offer || offer.currency !== q.currency || !Number.isInteger(quantity) || offer.price * quantity !== q.price)
    throw new ApiError('PRICE_CHANGED', 'offer changed; request a new quote');
  const policy = await effectivePolicy(tx, userId, policyFrom(cfg), now);
  const dk = dayKey(now, cfg.global.rewardTimezone);
  const used = await readCounter(tx, userId, dk, `exchange:${offer.id}`);
  if (used + quantity > offer.perDay) throw new ApiError('DAILY_LIMIT', 'daily exchange limit reached');
  // lock order: wallet (currency) → credit state
  const exchangeId = newId();
  await debit(tx, userId, offer.currency, q.price, {
    sourceType: 'CREDIT_EXCHANGE',
    sourceId: quoteId,
    transactionGroup: exchangeId,
    dayKey: dk,
  });
  const s = await lockAndAccrue(tx, userId, policy, now);
  if (!canAddReserve(policy, s, q.credits)) throw new ApiError('RESERVE_CAP', 'reserve is full');
  const next = { ...s, reserveBalance: s.reserveBalance + q.credits };
  await persist(tx, userId, next, policy);
  await addLot(tx, userId, offer.currency === 'coins' ? 'STICKER_EXCHANGE' : 'GEM_EXCHANGE', quoteId, q.credits);
  await writeLedger(tx, userId, {
    sourceType: 'CREDIT_EXCHANGE',
    sourceId: quoteId,
    freeDelta: 0,
    reserveDelta: q.credits,
    after: next,
    policy,
    group: exchangeId,
  });
  await addCounter(tx, userId, dk, `exchange:${offer.id}`, quantity);
  await tx`UPDATE economy.credit_exchange_quotes SET used_at = ${new Date(now)} WHERE quote_id = ${quoteId}`;
  await tx`INSERT INTO economy.credit_exchanges (exchange_id, quote_id, user_id, offer_id, currency, price, credits, day_key) VALUES (${exchangeId}, ${quoteId}, ${userId}, ${offer.id}, ${offer.currency}, ${q.price}, ${q.credits}, ${dk})`;
  return { exchangeId, free: next.freeBalance, reserve: next.reserveBalance };
}

/**
 * Take back the unspent play credits of one grant (grant_clawback, migration 0026). Only that grant's own credits:
 *  - a pending entitlement still waiting is withdrawn (voided, never added to any balance),
 *  - its reserve lot (and the lot of a pending entitlement claimed later) gives back what is left in it,
 *  - credits that went to the free slots count as spent first: only what is left of them after every free spend since
 *    the grant, and never more than the free balance now.
 * Nothing becomes negative and no debt is created. Replays are no-ops (the CLAWBACK ledger row is unique per grant).
 */
export async function clawbackCredits(
  tx: TxSql,
  userId: string,
  policy: CreditPolicy,
  grant: { sourceType: string; sourceId: string },
  now: number,
): Promise<{ granted: number; withdrawn: number; recovered: number }> {
  policy = await effectivePolicy(tx, userId, policy, now);
  const [done] = await tx`
    SELECT 1 FROM economy.play_credit_ledger
    WHERE source_type = 'CLAWBACK' AND source_id = ${grant.sourceId} AND user_id = ${userId}`;
  const [row] = await tx<{ id: number; free_delta: number; reserve_delta: number }[]>`
    SELECT id, free_delta, reserve_delta FROM economy.play_credit_ledger
    WHERE source_type = ${grant.sourceType} AND source_id = ${grant.sourceId} AND user_id = ${userId}`;
  const [pend] = await tx<
    { entitlement_id: string; amount: number; claimed_at: Date | null; voided_at: Date | null }[]
  >`
    SELECT entitlement_id, amount, claimed_at, voided_at FROM economy.pending_entitlements
    WHERE source_type = ${grant.sourceType} AND source_id = ${grant.sourceId} AND user_id = ${userId} FOR UPDATE`;
  const granted = (row ? row.free_delta + row.reserve_delta : 0) + (pend?.amount ?? 0);
  if (done || granted === 0) return { granted, withdrawn: 0, recovered: 0 };
  let withdrawn = 0;
  if (pend && !pend.claimed_at) {
    await tx`UPDATE economy.pending_entitlements SET claimed_at = ${new Date(now)}, voided_at = ${new Date(now)}
             WHERE entitlement_id = ${pend.entitlement_id}`;
    withdrawn = pend.amount;
  }
  // the lots this grant created: its own reserve part, and the lot a later claim of its pending part made
  const origins = [grant.sourceId, ...(pend?.claimed_at && !pend.voided_at ? [`pending:${pend.entitlement_id}`] : [])];
  const lots = await tx<{ lot_id: string; remaining: number }[]>`
    SELECT lot_id, remaining FROM economy.play_credit_lots
    WHERE user_id = ${userId} AND origin_transaction_id = ANY(${origins}) AND remaining > 0 FOR UPDATE`;
  const s = await lockAndAccrue(tx, userId, policy, now);
  let reserveTake = 0;
  for (const l of lots) {
    const take = Math.min(l.remaining, s.reserveBalance - reserveTake);
    if (take <= 0) continue;
    await tx`UPDATE economy.play_credit_lots SET remaining = remaining - ${take} WHERE lot_id = ${l.lot_id}`;
    reserveTake += take;
  }
  let freeTake = 0;
  if (row && row.free_delta > 0) {
    const [{ spent } = { spent: 0 }] = await tx<{ spent: number }[]>`
      SELECT coalesce(sum(-free_delta), 0)::int AS spent FROM economy.play_credit_ledger
      WHERE user_id = ${userId} AND id > ${row.id} AND free_delta < 0`;
    freeTake = Math.max(0, Math.min(row.free_delta - spent, s.freeBalance));
  }
  if (freeTake || reserveTake) {
    const next: CreditState = {
      ...s,
      freeBalance: s.freeBalance - freeTake,
      reserveBalance: s.reserveBalance - reserveTake,
    };
    await persist(tx, userId, next, policy);
    await writeLedger(tx, userId, {
      sourceType: 'CLAWBACK',
      sourceId: grant.sourceId,
      freeDelta: -freeTake,
      reserveDelta: -reserveTake,
      after: next,
      policy,
      group: newId(),
    });
  }
  return { granted, withdrawn, recovered: freeTake + reserveTake };
}
