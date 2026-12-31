/** Deleting an account, taking that back within 14 days, and the mail about it (ADR 0050), against real PostgreSQL. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processDeletions } from '../src/jobs/tasks';
import type { AccountMail } from '../src/services/account-mail';
import { ACCOUNT_RESTORE_MS, restoreAccount } from '../src/services/profiles';
import { call, publishSynthetic, setup, token, uid, type Harness } from './helpers';

describe.skipIf(!process.env.TEST_DATABASE_URL)('deleting and restoring an account', () => {
  let h: Harness;
  let sent: AccountMail[] = [];
  let failWith: string | null = null;
  const logs: unknown[] = [];
  const t0 = Date.parse('2026-12-10T04:00:00.000Z');
  beforeAll(async () => {
    h = await setup('account_restore', {
      start: t0,
      overrides: {
        mail: {
          send: async (m) => {
            if (failWith) throw Object.assign(new Error(`cannot write to ${m.to}`), { code: failWith });
            sent.push(m);
          },
        },
        log: (_level, msg, fields) => void logs.push({ msg, fields }),
      },
    });
    await publishSynthetic(h, { releaseId: 'account-restore-release', seq: 1 });
  });
  afterAll(async () => h?.close());
  beforeEach(() => {
    h.clock.t = t0;
    sent = [];
    failWith = null;
    logs.length = 0;
  });

  const signIn = (id: string, o: { guest?: boolean; providers?: string[]; email?: string } = {}) =>
    token(h, id, { providers: ['google'], email: `${id}@example.test`, ...o });
  async function player(o: { guest?: boolean; providers?: string[]; email?: string } = {}) {
    const id = uid();
    const tok = await signIn(id, o);
    expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
    return { id, tok };
  }
  const remove = (tok: string) => call(h, 'POST', '/v1/me/delete', { token: tok, body: { confirm: 'DELETE' } });
  const restore = (tok: string) => call(h, 'POST', '/v1/me/restore', { token: tok, body: { confirm: 'RESTORE' } });
  const outbox = async (id: string) =>
    (
      await h.admin<{ op: string; payload: unknown }[]>`
        SELECT op, payload FROM ops.projection_outbox WHERE entity = 'player' AND entity_id = ${id} ORDER BY cursor`
    ).map((r) => ({ ...r }));

  it('gives everything back when the player signs in again in time', async () => {
    const { id, tok } = await player();
    await h.admin`UPDATE game.profiles SET nickname = '小考', settings = '{"compact":true}'::jsonb,
                  showcase = ARRAY['first_exam'], xp_total = 420 WHERE user_id = ${id}`;
    const row = async () => {
      const [{ updated_at: _, ...rest } = {}] = await h.admin`SELECT * FROM game.profiles WHERE user_id = ${id}`;
      return rest;
    };
    const before = await row();
    const wallet = await h.admin`SELECT * FROM economy.wallets WHERE user_id = ${id} ORDER BY 1, 2`;
    expect(wallet.length).toBeGreaterThan(0);

    const until = new Date(t0 + ACCOUNT_RESTORE_MS).toISOString();
    expect((await remove(tok)).body.data).toEqual({ status: 'PENDING', restoreUntil: until });
    const refused = await call(h, 'GET', '/v1/me', { token: tok });
    expect(refused.status).toBe(401);
    expect(refused.body.error!.details).toEqual({ reason: 'ACCOUNT_DELETED', until, restorable: true });

    // the last minute, after the job has run many times
    h.clock.t = t0 + ACCOUNT_RESTORE_MS - 60_000;
    expect(await processDeletions(h.api, h.clock.now())).toEqual({ completed: 0 });
    const again = await signIn(id);
    expect((await restore(again)).body.data).toEqual({ restored: true });
    expect(await row()).toEqual(before);
    expect(await h.admin`SELECT * FROM economy.wallets WHERE user_id = ${id} ORDER BY 1, 2`).toEqual(wallet);
    expect(await h.admin`SELECT 1 FROM ops.account_deletion_jobs WHERE user_id = ${id}`).toHaveLength(0);
    expect(await outbox(id)).toEqual([
      { op: 'TOMBSTONE', payload: {} },
      { op: 'UPSERT', payload: { nickname: '小考' } },
    ]);
    expect((await call(h, 'GET', '/v1/me', { token: again })).status).toBe(200);
    // asking twice changes nothing more
    expect((await restore(again)).body.data).toEqual({ restored: true });
    expect(await outbox(id)).toHaveLength(2);
    // and it is not deleted when the old date comes
    expect(await processDeletions(h.api, t0 + 2 * ACCOUNT_RESTORE_MS)).toEqual({ completed: 0 });
  });

  it('is final after 14 days, whether or not the job has run', async () => {
    const { id, tok } = await player();
    await remove(tok);
    h.clock.t = t0 + ACCOUNT_RESTORE_MS;
    const late = await signIn(id);
    for (const run of [false, true]) {
      if (run) expect(await processDeletions(h.api, h.clock.now())).toEqual({ completed: 1 });
      const r = await restore(late);
      expect(r.status).toBe(401);
      expect(r.body.error!.details).toMatchObject({ reason: 'ACCOUNT_DELETED', restorable: false });
    }
    const [p] = await h.admin`SELECT nickname, deleted_at FROM game.profiles WHERE user_id = ${id}`;
    expect(p).toEqual({ nickname: '已刪除玩家', deleted_at: new Date(t0) });
  });

  it('does not wait for a guest, who cannot sign in again', async () => {
    const { id, tok } = await player({ guest: true });
    expect((await remove(tok)).body.data).toEqual({ status: 'PENDING', restoreUntil: null });
    expect((await call(h, 'GET', '/v1/me', { token: tok })).body.error!.details).toMatchObject({ restorable: false });
    expect((await restore(tok)).status).toBe(401);
    expect(await processDeletions(h.api, h.clock.now())).toEqual({ completed: 1 });
    expect((await h.admin`SELECT nickname FROM game.profiles WHERE user_id = ${id}`)[0]!.nickname).toBe('已刪除玩家');
    expect(sent).toEqual([]);
  });

  it('never both restores and scrubs', async () => {
    const { id, tok } = await player();
    await remove(tok);
    const last = t0 + ACCOUNT_RESTORE_MS - 1;
    await Promise.allSettled([
      h.api.begin((tx) => restoreAccount(tx, id, last)),
      processDeletions(h.api, t0 + ACCOUNT_RESTORE_MS),
    ]);
    const [p] = await h.admin<{ nickname: string; deleted_at: Date | null }[]>`
      SELECT nickname, deleted_at FROM game.profiles WHERE user_id = ${id}`;
    expect(p!.nickname === '已刪除玩家').toBe(p!.deleted_at !== null);
  });

  it('keeps a suspension, needs the exact confirmation, and is not open to everyone', async () => {
    const { id, tok } = await player();
    await h.admin`UPDATE game.profiles SET banned_until = ${new Date(t0 + 90 * 86_400_000)} WHERE user_id = ${id}`;
    await remove(tok);
    expect((await call(h, 'POST', '/v1/me/restore', { token: tok, body: {} })).status).toBe(400);
    expect((await call(h, 'POST', '/v1/me/restore', { body: { confirm: 'RESTORE' } })).status).toBe(401);
    expect((await restore(await signIn(uid()))).status).toBe(404);
    expect((await restore(tok)).status).toBe(200);
    expect((await call(h, 'PATCH', '/v1/me/settings', { token: tok, body: {} })).body.error!.code).toBe('BANNED');
  });

  it('limits how often one account goes back and forth', async () => {
    const { tok } = await player();
    for (let i = 0; i < 5; i++) {
      await remove(tok);
      expect((await restore(tok)).status).toBe(200);
    }
    await remove(tok);
    expect((await restore(tok)).body.error!.code).toBe('RATE_LIMITED');
    expect(sent).toHaveLength(6);
  });

  it('writes to the address of the account once, with the date, the way back and the support address', async () => {
    const { id, tok } = await player({ providers: ['apple', 'email'] });
    await Promise.all([remove(tok), remove(tok)]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: `${id}@example.test`, replyTo: 'hello@codegi.org' });
    for (const body of [sent[0]!.text, sent[0]!.html]) {
      expect(body).toContain('12 月 24 日 12:00'); // 04:00 UTC in Taipei
      expect(body).toContain('Apple 帳號或 Email');
      expect(body).toContain('hello@codegi.org');
    }
    // the address is kept nowhere
    expect(JSON.stringify(logs)).not.toContain('@example.test');
  });

  it('deletes the account also when the mail cannot be sent, and logs no address', async () => {
    failWith = 'E_RECIPIENT_NOT_ALLOWED';
    const { id, tok } = await player();
    expect((await remove(tok)).status).toBe(200);
    expect((await h.admin`SELECT deleted_at FROM game.profiles WHERE user_id = ${id}`)[0]!.deleted_at).not.toBeNull();
    expect(logs).toContainEqual({ msg: 'account mail not sent', fields: { code: 'E_RECIPIENT_NOT_ALLOWED' } });
    expect(JSON.stringify(logs)).not.toContain('@example.test');
  });
});
