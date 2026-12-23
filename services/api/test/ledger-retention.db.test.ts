/**
 * Currency ledger retention (migration 0069, ADR 0044) against real PostgreSQL: real-money rows stay for good, other
 * 汪鑽 rows live 120 days, 柯基幣 and 靈感 14, nothing goes before the daily fold counted it or while its player is under a hold, balances never
 * move, and the runtime role still cannot change or delete a row by itself.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { purgeLedgers } from '../src/jobs/lifecycle';
import { economySeries, runEconomyFoldJob } from '../src/services/dashboards';
import { setup, type Harness } from './helpers';

const DAY = 86_400_000;
let h: Harness;
beforeAll(async () => {
  h = await setup('ledger_retention');
});
afterAll(async () => h?.close());

async function player() {
  const id = randomUUID();
  await h.admin`INSERT INTO game.profiles (user_id, nickname, public_alias) VALUES (${id}, 'p', ${`a${id.slice(0, 8)}`})`;
  await h.admin`INSERT INTO economy.wallets (user_id, currency, balance) VALUES (${id}, 'coins', 700), (${id}, 'gems', 70)`;
  return id;
}
const ago = (days: number) => new Date(Date.now() - days * DAY);
const row = (user: string, currency: string, source: string, days: number) =>
  h.admin`INSERT INTO economy.ledger (user_id, currency, delta, balance_after, source_type, source_id, transaction_group, created_at)
          VALUES (${user}, ${currency}, 10, 700, ${source}, ${randomUUID()}, ${randomUUID()}, ${ago(days)})`;
const credit = (user: string, source: string, days: number) =>
  h.admin`INSERT INTO economy.play_credit_ledger (user_id, source_type, source_id, free_delta, reserve_delta, free_after,
            reserve_after, config_version, transaction_group, created_at)
          VALUES (${user}, ${source}, ${randomUUID()}, 1, 0, 1, 0, 'v', ${randomUUID()}, ${ago(days)})`;
const left = async (user: string) =>
  (
    await h.admin<{ k: string }[]>`
      SELECT currency || ':' || source_type || ':' || round(extract(epoch FROM now() - created_at) / 86400) AS k
      FROM economy.ledger WHERE user_id = ${user}
      UNION ALL SELECT 'credits:' || source_type || ':' || round(extract(epoch FROM now() - created_at) / 86400)
      FROM economy.play_credit_ledger WHERE user_id = ${user}`
  )
    .map((r) => r.k)
    .sort();

it('keeps purchases for good, gems for 120 days, coins and credits for 14', async () => {
  const [a, held] = [await player(), await player()];
  for (const u of [a, held]) {
    await row(u, 'gems', 'MISSION', 121);
    await row(u, 'gems', 'MISSION', 119);
    await row(u, 'gems', 'IAP', 800);
    await row(u, 'gems', 'PASS_REFUND', 800);
    await row(u, 'coins', 'IAP_BUNDLE', 800);
    await row(u, 'coins', 'IAP_BUNDLE', 30);
    await row(u, 'coins', 'PASS_DAILY', 30);
    await row(u, 'coins', 'MATCH_REWARD', 15);
    await row(u, 'coins', 'MATCH_REWARD', 13);
    await credit(u, 'ENTRY', 15);
    await credit(u, 'ENTRY', 13);
    await credit(u, 'IAP_BUNDLE', 800);
  }
  await h.admin`INSERT INTO ops.data_holds (subject_type, subject_id, reason, created_by) VALUES ('USER', ${held}, 'dispute', 'test')`;

  // nothing is counted yet, so nothing may go
  expect(await purgeLedgers(h.api)).toEqual({ coins: 0, gems: 0, credits: 0 });
  await runEconomyFoldJob(h.api, Date.now());
  const totals = await economySeries(h.api, Date.now(), 200);
  expect(await purgeLedgers(h.api)).toEqual({ coins: 1, gems: 1, credits: 1 });
  expect(await left(a)).toEqual(
    [
      'coins:IAP_BUNDLE:30',
      'coins:IAP_BUNDLE:800',
      'coins:MATCH_REWARD:13',
      'coins:PASS_DAILY:30',
      'credits:ENTRY:13',
      'credits:IAP_BUNDLE:800',
      'gems:IAP:800',
      'gems:PASS_REFUND:800',
      'gems:MISSION:119',
    ].sort(),
  );
  expect(await left(held)).toHaveLength(12);
  // the daily totals and the balance do not depend on the rows
  expect(await economySeries(h.api, Date.now(), 200)).toEqual(totals);
  const [w] = await h.admin<
    { balance: number }[]
  >`SELECT balance FROM economy.wallets WHERE user_id = ${a} AND currency = 'coins'`;
  expect(Number(w!.balance)).toBe(700);
  expect(await purgeLedgers(h.api)).toEqual({ coins: 0, gems: 0, credits: 0 });
});

it('is the only way a ledger row can go', async () => {
  const a = await player();
  await row(a, 'coins', 'MATCH_REWARD', 40);
  await expect(h.api`DELETE FROM economy.ledger WHERE user_id = ${a}`).rejects.toThrow(/permission denied/);
  await expect(h.admin`DELETE FROM economy.ledger WHERE user_id = ${a}`).rejects.toThrow(/append-only/);
  await expect(h.admin`UPDATE economy.ledger SET delta = 1 WHERE user_id = ${a}`).rejects.toThrow(/append-only/);
  await expect(h.api`SELECT cleanup.purge_ledgers(50001)`).rejects.toThrow(/limit/);
});
