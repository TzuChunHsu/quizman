/**
 * V8 §7 Single Operator Mode against real PostgreSQL (migration 0053): single-owner is the default, only an active
 * Owner with a fresh TOTP and a reason can switch, every switch is audited, the switch takes effect on the next admin
 * request, and anything unknown is refused rather than falling back to another mode.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { modeState, setMode } from '../src/services/operating-mode';
import { SECRETS, call, idemKey, publishSynthetic, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = uid();
const ops = uid();
const player = uid();

beforeAll(async () => {
  h = await setup('v8_mode', { start: Date.now(), overrides: { operatingMode: 'SINGLE_OWNER' } });
  await publishSynthetic(h, { releaseId: 'r-v8-mode-1', seq: 1 });
  await h.admin`INSERT INTO ops.staff (user_id, role) VALUES (${owner}, 'OWNER'), (${ops}, 'OPS')`;
  const tok = await token(h, player, { expInS: 86_400 });
  expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
});
afterAll(async () => h?.close());

const reauth = () => ({ method: 'TOTP', at: new Date(h.clock.t).toISOString() });
const getMode = async (staffId = owner) =>
  (await signedCall(h, 'GET', `/internal/admin/mode?staffId=${staffId}`, undefined, SECRETS.publishSigning)).body
    .data as { mode: string; source: string; role: string | null };
const setModeCall = (b: Record<string, unknown>) =>
  signedCall(h, 'POST', '/internal/admin/mode', { owner, reason: '只有我一個人營運', ...b }, SECRETS.publishSigning);
const act = (b: Record<string, unknown>) =>
  signedCall(
    h,
    'POST',
    '/internal/admin/actions',
    { reason: 'mode test', params: {}, idempotencyKey: idemKey('adm'), requestedBy: owner, ...b },
    SECRETS.publishSigning,
  );

describe('Single Operator Mode', () => {
  it('is the default, from the deploy, until the Owner stores a choice', async () => {
    expect(await getMode()).toMatchObject({ mode: 'SINGLE_OWNER', source: 'DEPLOY', role: 'OWNER' });
    expect((await getMode(ops)).role).toBe('OPS');
  });

  it('refuses a switch without TOTP, by anyone but the Owner, to an unknown mode or without a reason', async () => {
    h.clock.t = Math.max(h.clock.t, Date.now());
    expect((await setModeCall({ mode: 'MULTI_APPROVER' })).body.error?.code).toBe('FORBIDDEN');
    expect((await setModeCall({ mode: 'MULTI_APPROVER', owner: ops, reauth: reauth() })).body.error?.code).toBe(
      'FORBIDDEN',
    );
    expect((await setModeCall({ mode: 'ANYONE', reauth: reauth() })).status).toBe(400);
    expect((await setModeCall({ mode: 'MULTI_APPROVER', reason: 'x', reauth: reauth() })).status).toBe(400);
    const stale = { method: 'TOTP', at: new Date(h.clock.t - 3_600_000).toISOString() };
    expect((await setModeCall({ mode: 'MULTI_APPROVER', reauth: stale })).body.error?.code).toBe('FORBIDDEN');
    expect((await getMode()).source).toBe('DEPLOY');
  });

  it('switches with TOTP, audits it, and the next admin request follows the stored mode', async () => {
    h.clock.t = Math.max(h.clock.t, Date.now());
    // a request waiting for the Owner's own confirmation blocks the switch to multi-approver
    const waiting = await act({ action: 'coin_compensation', targetId: player, params: { amount: 100 } });
    expect(waiting.body.data?.status, JSON.stringify(waiting.body.error)).toBe('AWAITING_CONFIRMATION');
    expect((await setModeCall({ mode: 'MULTI_APPROVER', reauth: reauth() })).body.error?.code).toBe('INVALID_STATE');
    await signedCall(
      h,
      'POST',
      `/internal/admin/actions/${waiting.body.data.requestId}/owner`,
      { owner, decision: 'CANCEL' },
      SECRETS.publishSigning,
    );

    const ok = await setModeCall({ mode: 'MULTI_APPROVER', reauth: reauth() });
    expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
    expect(await getMode()).toMatchObject({ mode: 'MULTI_APPROVER', source: 'STORED' });
    const multi = await act({ action: 'coin_compensation', targetId: player, params: { amount: 100 } });
    expect(multi.body.data?.status, JSON.stringify(multi.body.error)).toBe('PENDING'); // another approver is needed now
    const [a] = await h.admin<{ detail: { from: string; to: string } }[]>`
      SELECT detail FROM ops.audit_log WHERE action = 'operating_mode.set' ORDER BY id DESC LIMIT 1`;
    expect(a!.detail).toMatchObject({ from: 'SINGLE_OWNER', to: 'MULTI_APPROVER' });

    await signedCall(
      h,
      'POST',
      `/internal/admin/actions/${multi.body.data.requestId}/owner`,
      { owner, decision: 'CANCEL' },
      SECRETS.publishSigning,
    );
    // and back to the single-owner default
    h.clock.t = Math.max(h.clock.t, Date.now());
    expect((await setModeCall({ mode: 'SINGLE_OWNER', reauth: reauth() })).status).toBe(200);
    const solo = await act({ action: 'coin_compensation', targetId: player, params: { amount: 100 } });
    expect(solo.body.data?.status, JSON.stringify(solo.body.error)).toBe('AWAITING_CONFIRMATION');
  });

  it('fails closed: an unknown mode is refused, never replaced by another', async () => {
    await expect(modeState(h.api as never, 'ANYONE' as never)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(
      setMode(
        h.api as never,
        { owner, mode: 'ROOT', reason: 'testing', reauth: reauth() as never },
        'SINGLE_OWNER',
        h.clock.t,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // the database itself refuses any other value
    await expect(h.admin`UPDATE ops.operating_mode SET mode = 'ANYONE'`).rejects.toThrow();
  });
});
