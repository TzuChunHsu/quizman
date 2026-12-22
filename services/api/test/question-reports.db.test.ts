/** 錯題回報: what the CMS shows, and that a valid report pays 汪鑽 once per question and only to a linked account. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
const owner = randomUUID();
beforeAll(async () => {
  h = await setup('question_reports');
  await publishSynthetic(h, { releaseId: 'reports', seq: 1 });
  await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES (${owner}, 'OWNER', true)`;
});
afterAll(() => h.close());

const player = async (guest = false) => {
  const id = uid();
  const t = await token(h, id, guest ? { guest: true } : {});
  await call(h, 'GET', '/v1/me', { token: t });
  return { id, t };
};
const report = async (t: string, questionId: string, note = '正確答案應該是第二個選項') =>
  call(h, 'POST', '/v1/reports', {
    token: t,
    body: { targetType: 'QUESTION', targetId: questionId, reason: 'WRONG_ANSWER', note },
  });
const decide = (id: string, decision: string, staffId = owner) =>
  signedCall(h, 'POST', `/internal/ops/question-reports/${id}/decide`, { decision, staffId }, SECRETS.publishSigning);
const gems = async (id: string) =>
  Number(
    (await h.admin`SELECT balance FROM economy.wallets WHERE user_id = ${id} AND currency = 'gems'`)[0]?.balance ?? 0,
  );

describe('question reports', () => {
  it('needs a description, shows the question, pays the first valid report once', async () => {
    const [q] = await h.admin<{ id: string }[]>`SELECT question_id::text AS id FROM content.question_versions LIMIT 1`;
    const a = await player();
    const b = await player();
    expect((await report(a.t, q!.id, '錯')).status).toBe(400);
    const first = (await report(a.t, q!.id)).body.data.reportId;
    const second = (await report(b.t, q!.id)).body.data.reportId;

    const shown = await signedCall(
      h,
      'POST',
      '/internal/ops/question-reports',
      { ids: [first] },
      SECRETS.publishSigning,
    );
    expect(shown.body.data.rows[0]).toMatchObject({
      questionId: q!.id,
      reason: 'WRONG_ANSWER',
      note: '正確答案應該是第二個選項',
      status: 'OPEN',
      sameQuestion: 2,
      gems: 0,
    });
    expect(shown.body.data.rows[0].options).toContain(shown.body.data.rows[0].answer);

    expect((await decide(first, 'VALID', randomUUID())).status).toBe(403);
    expect((await decide(first, 'VALID')).body.data).toEqual({ status: 'RESOLVED', gems: 15, outcome: 'PAID' });
    expect((await decide(first, 'VALID')).body.data.outcome).toBe('ALREADY_DECIDED');
    expect((await decide(second, 'VALID')).body.data.outcome).toBe('NOT_FIRST');
    expect([await gems(a.id), await gems(b.id)]).toEqual([15, 0]);
    const mail = await call(h, 'GET', '/v1/me/mail', { token: a.t });
    expect(JSON.stringify(mail.body.data)).toContain('謝謝你抓到錯題');
    expect(await h.admin`SELECT 1 FROM ops.audit_log WHERE action = 'question_report_decide'`).toHaveLength(2);
  });

  it('a wrong report and a guest get no 汪鑽', async () => {
    const [q] = await h.admin<
      { id: string }[]
    >`SELECT question_id::text AS id FROM content.question_versions OFFSET 1 LIMIT 1`;
    const g = await player(true);
    const p = await player();
    expect((await decide((await report(p.t, q!.id)).body.data.reportId, 'INVALID')).body.data.outcome).toBe('REJECTED');
    expect((await decide((await report(g.t, q!.id)).body.data.reportId, 'VALID')).body.data.outcome).toBe('GUEST');
    expect([await gems(g.id), await gems(p.id)]).toEqual([0, 0]);
  });
});
