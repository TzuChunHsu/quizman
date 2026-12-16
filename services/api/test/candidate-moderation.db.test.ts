import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECRETS, setup, signedCall, uid, type Harness } from './helpers';

describe.skipIf(!process.env.TEST_DATABASE_URL)('signed candidate moderation bridge', () => {
  let h: Harness;
  const listPath = '/internal/admin/survival/candidates';

  beforeAll(async () => {
    h = await setup('candidate_moderation');
  }, 60_000);
  afterAll(async () => h?.close());

  it('authorizes active linked owner staff and audits stock DB state without publishing', async () => {
    const owner = uid();
    const reviewer = uid();
    const support = uid();
    const inactive = uid();
    const candidateId = uid();
    await h.admin`INSERT INTO ops.staff (user_id, role, active) VALUES
      (${owner}, 'OWNER', true), (${reviewer}, 'CONTENT', true),
      (${support}, 'SUPPORT', true), (${inactive}, 'CONTENT', false)`;
    await h.admin`INSERT INTO game.cs_candidate_answers (candidate_id, category_id, normalized_answer, display_answer)
      VALUES (${candidateId}, 'fruits', 'plum', 'plum')`;

    const get = (staffId: string, secret = SECRETS.publishSigning) =>
      signedCall(h, 'POST', `${listPath}/list`, { staffId }, secret);
    const review = (body: unknown) =>
      signedCall(h, 'POST', `${listPath}/${candidateId}/review`, body, SECRETS.publishSigning);

    const listed = await get(owner);
    expect(listed.status).toBe(200);
    const expectedRevision = listed.body.data.candidates[0].revision;
    expect(expectedRevision).toBe('PENDING:0');
    expect((await get(owner, SECRETS.serviceSigning)).status).toBe(401);
    expect((await signedCall(h, 'POST', `${listPath}/list`, {}, SECRETS.publishSigning)).status).toBe(400);
    expect((await review({ status: 'APPROVED', reviewedBy: owner })).status).toBe(400);
    for (const staffId of [reviewer, support, inactive, uid()]) {
      expect((await get(staffId)).status).toBe(403);
      expect((await review({ staffId, status: 'APPROVED', expectedRevision })).status).toBe(403);
    }
    expect((await review({ staffId: owner, status: 'MERGED', expectedRevision })).status).toBe(400);
    const r = await review({
      staffId: owner,
      status: 'APPROVED',
      reviewReason: 'verified',
      expectedRevision,
    });
    expect(r.status).toBe(200);
    expect(r.body.data.candidate).toMatchObject({
      candidateId,
      status: 'APPROVED',
      reviewedBy: owner,
    });
    expect(r.body.data.candidate.revision).toMatch(/^APPROVED:[1-9][0-9]+$/);
    const stale = await review({ staffId: owner, status: 'REJECTED', expectedRevision });
    expect(stale.status).toBe(409);
    const retry = await review({ staffId: owner, status: 'APPROVED', reviewReason: 'verified', expectedRevision });
    expect(retry.status).toBe(409);
    const audit =
      await h.admin`SELECT actor, actor_role, action, detail FROM ops.audit_log WHERE target = ${candidateId}`;
    expect(audit).toEqual([
      {
        actor: owner,
        actor_role: 'OWNER',
        action: 'survival.candidate_review',
        detail: { from: 'PENDING', to: 'APPROVED', canonicalAnswerId: null },
      },
    ]);
    expect(await h.admin`SELECT release_id FROM content.active_release`).toHaveLength(0);

    const currentRevision = r.body.data.candidate.revision;
    const competing = await Promise.all([
      review({ staffId: owner, status: 'ARCHIVED', expectedRevision: currentRevision }),
      review({ staffId: owner, status: 'REJECTED', expectedRevision: currentRevision }),
    ]);
    expect(competing.map(({ status }) => status).sort()).toEqual([200, 409]);
    const winner = competing.find(({ status }) => status === 200)?.body.data.candidate;
    const [settled] = await h.admin`SELECT status FROM game.cs_candidate_answers WHERE candidate_id = ${candidateId}`;
    expect(settled?.status).toBe(winner?.status);
    const decisions = await h.admin`SELECT actor, detail FROM ops.audit_log WHERE target = ${candidateId}`;
    expect(decisions).toHaveLength(2);
    expect(decisions).toContainEqual({
      actor: owner,
      detail: { from: 'APPROVED', to: winner?.status, canonicalAnswerId: null },
    });
  });
});
