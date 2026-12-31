/** 玩家檢舉: one open report per player and kind, what the CMS shows, and that a decision renames, answers and logs once. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, idemKey, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = randomUUID();
beforeAll(async () => {
  h = await setup('player_reports');
  await publishSynthetic(h, {
    releaseId: 'player-reports',
    seq: 1,
    config: { user: { blockedNameWords: ['臭豆腐'] } },
  } as never);
  await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${owner}, 'OWNER', true)`;
});
afterAll(() => h.close());

const player = async (guest = false) => {
  const id = uid();
  const t = await token(h, id, guest ? { guest: true } : {});
  await call(h, 'GET', '/v1/me', { token: t });
  return { id, t };
};
const report = (t: string, targetId: string, o: Record<string, unknown> = {}) =>
  call(h, 'POST', '/v1/reports', {
    token: t,
    body: { targetType: 'NICKNAME', targetId, reason: 'OFFENSIVE', ...o },
  });
const signed = (path: string, body: unknown) => signedCall(h, 'POST', path, body, SECRETS.publishSigning);
const decide = (id: string, decision: string, staffId = owner) =>
  signed(`/internal/ops/player-reports/${id}/decide`, { decision, staffId });
const mails = async (id: string) =>
  (
    await h.admin<{ title: string }[]>`
      SELECT c.title FROM game.mail_recipients r JOIN game.mail_campaigns c USING (campaign_id)
      WHERE r.user_id = ${id} ORDER BY c.title`
  ).map((m) => m.title);

describe('player reports', () => {
  it('refuses yourself and strangers, and joins a repeated report', async () => {
    const a = await player();
    const b = await player(true);
    expect((await report(a.t, a.id)).status).toBe(400);
    expect((await report(a.t, randomUUID())).status).toBe(404);
    expect((await report(a.t, 'not-an-id')).status).toBe(404);
    const [first, second] = [await report(a.t, b.id), await report(a.t, b.id)];
    expect(first.status).toBe(201);
    expect(second.body.data.reportId).toBe(first.body.data.reportId);
    // a guest may report too, and another reason is another report
    expect((await report(b.t, a.id, { targetType: 'PLAYER_BEHAVIOR', reason: 'CHEATING' })).status).toBe(201);
  });

  it('shows the player to the CMS, renames once, tells both and logs it', async () => {
    const [a, b, bad] = [await player(), await player(), await player()];
    const id = (await report(a.t, bad.id, { note: ' 名字很難聽 ' })).body.data.reportId;
    await report(b.t, bad.id);
    const [row] = (await signed('/internal/ops/player-reports', { ids: [id] })).body.data.rows;
    expect(row).toMatchObject({ targetId: bad.id, note: '名字很難聽', status: 'OPEN', reports: 2, reporters: 2 });
    // the question list never shows a player report
    expect((await signed('/internal/ops/question-reports', { ids: [id] })).body.data.rows).toEqual([]);

    expect((await decide(id, 'RESET_NAME', randomUUID())).status).toBe(403);
    const done = (await decide(id, 'RESET_NAME')).body.data;
    expect(done).toMatchObject({ status: 'RESOLVED', outcome: 'RESET_NAME' });
    expect((await call(h, 'GET', '/v1/me', { token: bad.t })).body.data.nickname).toBe(done.nickname);
    expect((await decide(id, 'NO_ACTION')).body.data.outcome).toBe('ALREADY_DECIDED');
    expect(await mails(bad.id)).toEqual(['你的暱稱已重設']);
    expect(await mails(a.id)).toEqual(['檢舉處理完成']);
    const log = await h.admin`SELECT 1 FROM ops.audit_log WHERE action = 'player_report_decide' AND target = ${id}`;
    expect(log).toHaveLength(1);
  });

  it('closes a report without touching the player', async () => {
    const [a, b] = [await player(), await player()];
    const name = (await call(h, 'GET', '/v1/me', { token: b.t })).body.data.nickname;
    const id = (await report(a.t, b.id)).body.data.reportId;
    expect((await decide(id, 'NO_ACTION')).body.data).toMatchObject({ status: 'REJECTED', nickname: null });
    expect((await call(h, 'GET', '/v1/me', { token: b.t })).body.data.nickname).toBe(name);
    expect(await mails(b.id)).toEqual([]);
  });

  it('refuses names from the built-in list and from the settings, and says why', async () => {
    const p = await player();
    const rename = (nickname: string) =>
      call(h, 'POST', '/v1/me/nickname', { token: p.t, body: { nickname }, idem: idemKey() });
    const reason = async (nickname: string) =>
      ((await rename(nickname)).body.error?.details as { reason?: string } | undefined)?.reason;
    expect(await reason('我愛臭豆腐')).toBe('NAME_BLOCKED_WORD');
    expect(await reason('考考你官方')).toBe('NAME_RESERVED');
    expect(await reason('加賴 abc12')).toBe('NAME_CONTACT');
    expect((await rename('柯基隊長')).body.data).toMatchObject({ kind: 'FREE' });
  });
});
