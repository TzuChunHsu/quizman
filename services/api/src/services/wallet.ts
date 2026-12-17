/**
 * Wallet & ledger (plan §04 交易, §08.1, T02B-03). Every balance change:
 *  - locks the wallet row (consistent order: coins before gems, by user id),
 *  - writes an append-only ledger row with a UNIQUE business source key,
 *  - never lets a spendable balance go negative.
 * A repeated source key is a no-op returning the original entry (safe replay).
 */
import type { Sql, TxSql } from '@ka/db';
import type { Currency } from '@ka/game-engine';
import { ApiError } from '@ka/shared';

export interface LedgerSource {
  sourceType: string;
  sourceId: string;
  componentId?: string;
  transactionGroup: string;
  dayKey?: string;
}

export interface LedgerEntry {
  id: number;
  delta: number;
  balanceAfter: number;
  replayed: boolean;
}

export async function ensureWallets(tx: TxSql, userId: string): Promise<void> {
  await tx`INSERT INTO economy.wallets (user_id, currency) VALUES (${userId}, 'coins'), (${userId}, 'gems') ON CONFLICT DO NOTHING`;
}

async function existing(tx: TxSql, userId: string, currency: Currency, src: LedgerSource): Promise<LedgerEntry | null> {
  const [row] = await tx<{ id: number; delta: number; balance_after: number }[]>`
    SELECT id, delta, balance_after FROM economy.ledger
    WHERE source_type = ${src.sourceType} AND source_id = ${src.sourceId} AND user_id = ${userId}
      AND currency = ${currency} AND component_id = ${src.componentId ?? ''}`;
  return row ? { id: row.id, delta: row.delta, balanceAfter: row.balance_after, replayed: true } : null;
}

export async function lockWallet(tx: TxSql, userId: string, currency: Currency) {
  const [w] = await tx<{ balance: number; debt: number }[]>`
    SELECT balance, debt FROM economy.wallets WHERE user_id = ${userId} AND currency = ${currency} FOR UPDATE`;
  if (!w) throw new ApiError('NOT_FOUND', 'wallet missing');
  return w;
}

/**
 * Credit (grant) an amount. amount must be > 0.
 *
 * One statement: a repeated source key returns the original entry; otherwise the wallet row is locked and updated
 * (incoming value first pays down any refund debt) and the ledger row is written with the balance after. Same rows,
 * same lock, same arithmetic and the same unique-key guard as the read, lock, update and insert it replaces; a missing
 * wallet still answers NOT_FOUND and a concurrent duplicate still fails on the ledger's unique source key.
 */
export async function credit(
  tx: TxSql,
  userId: string,
  currency: Currency,
  amount: number,
  src: LedgerSource,
): Promise<LedgerEntry> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError('credit amount must be a positive integer');
  const component = src.componentId ?? '';
  const [row] = await tx<{ id: number; delta: number; balance_after: number; replayed: boolean }[]>`
    WITH prior AS (
      SELECT id, delta, balance_after FROM economy.ledger
      WHERE source_type = ${src.sourceType} AND source_id = ${src.sourceId} AND user_id = ${userId}
        AND currency = ${currency} AND component_id = ${component}
    ), w AS (
      UPDATE economy.wallets
      SET balance = balance + (${amount}::bigint - least(debt, ${amount}::bigint)),
          debt = debt - least(debt, ${amount}::bigint),
          revision = revision + 1, updated_at = now()
      WHERE user_id = ${userId} AND currency = ${currency} AND NOT EXISTS (SELECT 1 FROM prior)
      RETURNING balance, debt
    ), ins AS (
      INSERT INTO economy.ledger (user_id, currency, delta, balance_after, debt_after, source_type, source_id, component_id, transaction_group, day_key)
      SELECT ${userId}::uuid, ${currency}::text, ${amount}::bigint, w.balance, w.debt, ${src.sourceType}::text, ${src.sourceId}::text,
             ${component}::text, ${src.transactionGroup}::uuid, ${src.dayKey ?? null}::text
      FROM w
      RETURNING id, delta, balance_after
    )
    SELECT id, delta, balance_after, true AS replayed FROM prior
    UNION ALL
    SELECT id, delta, balance_after, false AS replayed FROM ins`;
  if (!row) throw new ApiError('NOT_FOUND', 'wallet missing');
  return {
    id: Number(row.id),
    delta: Number(row.delta),
    balanceAfter: Number(row.balance_after),
    replayed: row.replayed,
  };
}

/** Debit (spend). Fails with INSUFFICIENT_FUNDS; outstanding refund debt blocks paid spending. */
export async function debit(
  tx: TxSql,
  userId: string,
  currency: Currency,
  amount: number,
  src: LedgerSource,
): Promise<LedgerEntry> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError('debit amount must be a positive integer');
  const prior = await existing(tx, userId, currency, src);
  if (prior) return prior;
  const w = await lockWallet(tx, userId, currency);
  if (w.debt > 0)
    throw new ApiError('INSUFFICIENT_FUNDS', 'outstanding refund balance must be settled first', {
      debt: w.debt,
      currency,
    });
  if (w.balance < amount)
    throw new ApiError('INSUFFICIENT_FUNDS', `not enough ${currency}`, {
      balance: w.balance,
      required: amount,
      currency,
    });
  const newBalance = w.balance - amount;
  await tx`UPDATE economy.wallets SET balance = ${newBalance}, revision = revision + 1, updated_at = now()
           WHERE user_id = ${userId} AND currency = ${currency}`;
  const [row] = await tx<{ id: number }[]>`
    INSERT INTO economy.ledger (user_id, currency, delta, balance_after, debt_after, source_type, source_id, component_id, transaction_group, day_key)
    VALUES (${userId}, ${currency}, ${-amount}, ${newBalance}, 0, ${src.sourceType}, ${src.sourceId}, ${src.componentId ?? ''}, ${src.transactionGroup}, ${src.dayKey ?? null})
    RETURNING id`;
  return { id: row!.id, delta: -amount, balanceAfter: newBalance, replayed: false };
}

/**
 * Reverse value for a refunded purchase: take what's available, the rest becomes debt (plan §04 退款, T07-04).
 * Never rewrites history and never produces a negative spendable balance.
 */
export async function reverseWithDebt(
  tx: TxSql,
  userId: string,
  currency: Currency,
  amount: number,
  src: LedgerSource,
): Promise<{ reversed: number; debtAdded: number }> {
  const prior = await existing(tx, userId, currency, src);
  if (prior) return { reversed: -prior.delta, debtAdded: 0 };
  const w = await lockWallet(tx, userId, currency);
  const take = Math.min(w.balance, amount);
  const debtAdded = amount - take;
  const newBalance = w.balance - take;
  const newDebt = w.debt + debtAdded;
  await tx`UPDATE economy.wallets SET balance = ${newBalance}, debt = ${newDebt}, revision = revision + 1, updated_at = now()
           WHERE user_id = ${userId} AND currency = ${currency}`;
  // Ledger invariant: Σ delta = balance − debt. A reversal always records −amount (taken + new debt).
  await tx`
    INSERT INTO economy.ledger (user_id, currency, delta, balance_after, debt_after, source_type, source_id, component_id, transaction_group)
    VALUES (${userId}, ${currency}, ${-amount}, ${newBalance}, ${newDebt}, ${src.sourceType}, ${src.sourceId}, ${src.componentId ?? ''}, ${src.transactionGroup})`;
  return { reversed: take, debtAdded };
}

export async function balances(
  tx: TxSql | Sql,
  userId: string,
): Promise<Record<Currency, { balance: number; debt: number }>> {
  const rows = await tx<
    { currency: Currency; balance: number; debt: number }[]
  >`SELECT currency, balance, debt FROM economy.wallets WHERE user_id = ${userId}`;
  const out = { coins: { balance: 0, debt: 0 }, gems: { balance: 0, debt: 0 } };
  for (const r of rows) out[r.currency] = { balance: r.balance, debt: r.debt };
  return out;
}

/**
 * Take back the unspent coins of one grant (grant_clawback, migration 0026). Every coin spent since the grant counts
 * against the grant first, in the player's favour, so coins earned or bought later are never touched; the amount is
 * also never more than the balance now. Never creates debt or a negative balance. A replay returns the first result.
 */
export async function clawbackCoins(
  tx: TxSql,
  userId: string,
  grant: { sourceType: string; sourceId: string },
  transactionGroup: string,
  currency: Currency = 'coins',
): Promise<{ granted: number; recovered: number }> {
  const [g] = await tx<{ id: number; delta: number }[]>`
    SELECT id, delta FROM economy.ledger
    WHERE source_type = ${grant.sourceType} AND source_id = ${grant.sourceId} AND user_id = ${userId} AND currency = ${currency}`;
  if (!g || g.delta <= 0) return { granted: 0, recovered: 0 };
  const granted = Number(g.delta);
  const prior = await existing(tx, userId, currency, {
    sourceType: 'CLAWBACK',
    sourceId: grant.sourceId,
    transactionGroup,
  });
  if (prior) return { granted, recovered: -prior.delta };
  const w = await lockWallet(tx, userId, currency);
  const [{ spent } = { spent: 0 }] = await tx<{ spent: number }[]>`
    SELECT coalesce(sum(-delta), 0)::bigint AS spent FROM economy.ledger
    WHERE user_id = ${userId} AND currency = ${currency} AND id > ${g.id} AND delta < 0`;
  const take = Math.max(0, Math.min(granted - Number(spent), Number(w.balance)));
  if (take === 0) return { granted, recovered: 0 };
  const newBalance = Number(w.balance) - take;
  await tx`UPDATE economy.wallets SET balance = ${newBalance}, revision = revision + 1, updated_at = now()
           WHERE user_id = ${userId} AND currency = ${currency}`;
  await tx`
    INSERT INTO economy.ledger (user_id, currency, delta, balance_after, debt_after, source_type, source_id, transaction_group)
    VALUES (${userId}, ${currency}, ${-take}, ${newBalance}, ${w.debt}, 'CLAWBACK', ${grant.sourceId}, ${transactionGroup})`;
  return { granted, recovered: take };
}
