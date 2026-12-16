import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, uid, type Harness } from './helpers';
import { credit, ensureWallets } from '../src/services/wallet';

// Deliberately not a product service or migration. This test assumes the caller's verified identity.
// Do not use it as a policy gate, API or replacement for the protected campaign approval path.
const fixtureUrl = process.env.TEST_DATABASE_URL;
const dbName = 'ka_test_redemption_coin_fixture';
const fixturePort = '56889';

describe.skipIf(!fixtureUrl || process.env.TEST_REDEMPTION_FIXTURE !== 'synthetic')(
  'synthetic coin redemption settlement rehearsal',
  () => {
    let h: Harness;
    const actors = Array.from({ length: 32 }, () => uid());

    beforeAll(async () => {
      const target = new URL(fixtureUrl!);
      if (target.hostname !== '127.0.0.1' || target.port !== fixturePort || target.pathname !== '/postgres') {
        throw new Error('Run this rehearsal only on a disposable loopback PostgreSQL fixture port 56889');
      }
      h = await setup('redemption_coin_fixture');
      const [db] = await h.admin<{ name: string }[]>`SELECT current_database() AS name`;
      if (db?.name !== dbName) throw new Error('Unexpected coin rehearsal database');
      await h.admin.unsafe(`
      CREATE TABLE economy.fixture_redeem_campaign (
        id uuid PRIMARY KEY, amount int NOT NULL CHECK (amount > 0),
        budget int NOT NULL CHECK (budget >= 0), cap int NOT NULL CHECK (cap > 0),
        per_actor int NOT NULL CHECK (per_actor > 0), active boolean NOT NULL DEFAULT true,
        issued int NOT NULL DEFAULT 0 CHECK (issued >= 0 AND issued <= cap),
        spent int NOT NULL DEFAULT 0 CHECK (spent >= 0 AND spent <= budget)
      );
      CREATE TABLE economy.fixture_redeem_receipt (
        id uuid PRIMARY KEY, campaign uuid NOT NULL REFERENCES economy.fixture_redeem_campaign(id),
        actor uuid NOT NULL, request_id uuid NOT NULL, delta int NOT NULL,
        UNIQUE (campaign, actor, request_id)
      );
      GRANT SELECT, UPDATE ON economy.fixture_redeem_campaign TO ka_api;
      GRANT SELECT, INSERT ON economy.fixture_redeem_receipt TO ka_api;
    `);
      await h.admin.begin(async (tx) => {
        for (const actor of actors) {
          await tx`INSERT INTO game.profiles(user_id,nickname,public_alias) VALUES (${actor}, 'Synthetic', ${actor})`;
          await ensureWallets(tx, actor);
        }
      });
    });
    afterAll(async () => h?.close());

    async function claim(campaign: string, actor: string, request: string, abort = false) {
      return h.api.begin(async (tx) => {
        const [db] = await tx<{ name: string }[]>`SELECT current_database() AS name`;
        if (db?.name !== dbName) throw new Error('Refusing non-fixture settlement');
        const [c] = await tx<
          {
            active: boolean;
            amount: number;
            budget: number;
            cap: number;
            per_actor: number;
            issued: number;
            spent: number;
          }[]
        >`SELECT * FROM economy.fixture_redeem_campaign WHERE id = ${campaign} FOR UPDATE`;
        if (!c) throw new Error('Missing fixture campaign');
        const [prior] = await tx<{ id: string; delta: number }[]>`
        SELECT id,delta FROM economy.fixture_redeem_receipt
        WHERE campaign=${campaign} AND actor=${actor} AND request_id=${request}`;
        if (prior) return prior;
        if (!c.active || c.issued >= c.cap || c.spent + c.amount > c.budget) return null;
        const [used] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM economy.fixture_redeem_receipt WHERE campaign=${campaign} AND actor=${actor}`;
        if (used!.n >= c.per_actor) return null;
        const id = uid();
        const ledger = await credit(tx, actor, 'coins', c.amount, {
          sourceType: 'REDEEM_FIXTURE',
          sourceId: id,
          transactionGroup: id,
        });
        await tx`INSERT INTO economy.fixture_redeem_receipt VALUES (${id},${campaign},${actor},${request},${ledger.delta})`;
        await tx`UPDATE economy.fixture_redeem_campaign SET issued=issued+1,spent=spent+${c.amount} WHERE id=${campaign}`;
        if (abort) throw new Error('Synthetic interruption before commit');
        return { id, delta: ledger.delta };
      });
    }

    it.each([100, 1000])('serializes %s attempts without overspending or duplicate grants', async (n) => {
      const campaign = uid();
      await h.admin`INSERT INTO economy.fixture_redeem_campaign(id,amount,budget,cap,per_actor)
      VALUES (${campaign},7,121,40,2)`;
      const claims = Array.from({ length: n }, (_, i) => ({ actor: actors[i % actors.length]!, request: uid() }));
      const attempts = await Promise.all(claims.map(({ actor, request }) => claim(campaign, actor, request)));
      const wins = attempts.filter((value) => value !== null);
      expect(wins).toHaveLength(17);
      expect(new Set(wins.map((r) => r.id)).size).toBe(17);
      const stats = await h.admin`SELECT issued,spent FROM economy.fixture_redeem_campaign WHERE id=${campaign}`;
      expect(stats).toEqual([{ issued: 17, spent: 119 }]);
      const ledger = await h.admin`SELECT count(*)::int n,sum(l.delta)::int total
      FROM economy.ledger l JOIN economy.fixture_redeem_receipt r ON l.source_id=r.id::text
      WHERE l.source_type='REDEEM_FIXTURE' AND r.campaign=${campaign}`;
      expect(ledger).toEqual([{ n: 17, total: 119 }]);
      const [greatest] = await h.admin<{ max: number }[]>`SELECT max(n)::int AS max FROM (
      SELECT count(*) AS n FROM economy.fixture_redeem_receipt WHERE campaign=${campaign} GROUP BY actor
    ) AS groups`;
      expect(greatest!.max).toBeLessThanOrEqual(2);
      const winner = attempts.findIndex((result) => result !== null);
      const { actor, request } = claims[winner]!;
      await h.admin`UPDATE economy.fixture_redeem_campaign SET active=false WHERE id=${campaign}`;
      expect(await claim(campaign, actor, request)).toEqual(attempts[winner]);
      expect(await claim(campaign, actor, uid())).toBeNull();
    });

    it('does not grant when a concurrent pause wins the campaign lock', async () => {
      const campaign = uid();
      await h.admin`INSERT INTO economy.fixture_redeem_campaign(id,amount,budget,cap,per_actor)
      VALUES (${campaign},7,21,3,2)`;
      let announce!: () => void;
      let commit!: () => void;
      const paused = new Promise<void>((resolve) => {
        announce = resolve;
      });
      const hold = new Promise<void>((resolve) => {
        commit = resolve;
      });
      const pause = h.admin.begin(async (tx) => {
        await tx`UPDATE economy.fixture_redeem_campaign SET active=false WHERE id=${campaign}`;
        announce();
        await hold;
      });
      await paused;
      const pending = claim(campaign, actors[0]!, uid());
      commit();
      await pause;
      expect(await pending).toBeNull();
      expect(await h.admin`SELECT issued,spent FROM economy.fixture_redeem_campaign WHERE id=${campaign}`).toEqual([
        { issued: 0, spent: 0 },
      ]);
    });

    it('rolls back interrupted wallet, ledger, receipt and counters as one transaction', async () => {
      const campaign = uid(),
        request = uid(),
        actor = actors[0]!;
      await h.admin`INSERT INTO economy.fixture_redeem_campaign(id,amount,budget,cap,per_actor)
      VALUES (${campaign},7,21,3,2)`;
      const previous =
        await h.admin`SELECT balance,revision FROM economy.wallets WHERE user_id=${actor} AND currency='coins'`;
      const ledgerBefore =
        await h.admin`SELECT count(*) FROM economy.ledger WHERE user_id=${actor} AND source_type='REDEEM_FIXTURE'`;
      await expect(claim(campaign, actor, request, true)).rejects.toThrow('Synthetic interruption');
      expect(
        await h.admin`SELECT balance,revision FROM economy.wallets WHERE user_id=${actor} AND currency='coins'`,
      ).toEqual(previous);
      expect(
        await h.admin`SELECT count(*) FROM economy.ledger WHERE user_id=${actor} AND source_type='REDEEM_FIXTURE'`,
      ).toEqual(ledgerBefore);
      expect(await h.admin`SELECT issued,spent FROM economy.fixture_redeem_campaign WHERE id=${campaign}`).toEqual([
        { issued: 0, spent: 0 },
      ]);
      expect(await h.admin`SELECT id FROM economy.fixture_redeem_receipt WHERE campaign=${campaign}`).toEqual([]);
      const delivered = await claim(campaign, actor, request);
      expect(delivered?.delta).toBe(7);
      expect(await claim(campaign, actor, request)).toEqual(delivered);
    });
  },
);
