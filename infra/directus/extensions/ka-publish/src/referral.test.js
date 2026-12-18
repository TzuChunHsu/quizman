import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanReferralPayload,
  milestonesFrom,
  referralDraftFromRow,
  referralRefusalText,
  referralReportSummary,
} from './referral.js';

const ID = '00000000-0000-4000-8000-000000000003';
const MAIL = '00000000-0000-4000-8000-000000000004';
const STAFF = '00000000-0000-4000-8000-000000000002';

test('every api_* field is taken out of an editor payload', () => {
  const clean = cleanReferralPayload({
    title: '好友集結',
    api_status: 'ACTIVE',
    api_revision: 3,
    api_stats: {},
    api_report: 'x',
    api_reviews: [],
    api_result: {},
  });
  assert.deepEqual(clean, { title: '好友集結' });
});

test('milestones accept the JSON editor text or an array, and anything else is empty', () => {
  assert.deepEqual(milestonesFrom(`[{"count":1,"mailCampaignId":"${MAIL}"}]`), [{ count: 1, mailCampaignId: MAIL }]);
  assert.deepEqual(milestonesFrom([{ count: '3', mailCampaignId: MAIL }]), [{ count: 3, mailCampaignId: MAIL }]);
  assert.deepEqual(milestonesFrom('not json'), []);
  assert.deepEqual(milestonesFrom({ count: 1 }), []);
});

test('the draft maps every editor field, with the documented defaults', () => {
  const d = referralDraftFromRow(
    {
      id: ID,
      title: '好友集結大作戰',
      rules_text: '規則',
      starts_at: '2027-01-01T00:00:00Z',
      ends_at: '2027-02-01T00:00:00Z',
      invitee_mail_campaign: MAIL,
      milestones: [{ count: 1, mailCampaignId: MAIL }],
    },
    STAFF,
  );
  assert.deepEqual(d, {
    campaignId: ID,
    title: '好友集結大作戰',
    rulesText: '規則',
    startsAt: '2027-01-01T00:00:00.000Z',
    endsAt: '2027-02-01T00:00:00.000Z',
    qualifyMinGames: 3,
    qualifyMinDays: 2,
    qualifyWindowDays: 30,
    maxRewardedInvites: 50,
    reviewBindsPerDay: 10,
    inviteeMailCampaign: MAIL,
    milestones: [{ count: 1, mailCampaignId: MAIL }],
    editedBy: STAFF,
  });
});

test('refusals and the report are plain zh-TW without player names', () => {
  const t = referralRefusalText({
    message: 'request validation failed',
    details: { issues: [{ path: 'milestones', message: 'counts must increase' }] },
  });
  assert.match(t, /^邀請活動沒有存檔/);
  assert.match(t, /milestones: counts must increase/);
  const r = referralReportSummary({
    bindings: { QUALIFIED: 2, PENDING: 5, REVIEW: 1 },
    rewards: { INVITEE: 2, 'MILESTONE:1': 1 },
    bindsLast24h: 3,
    openReviews: 1,
  });
  assert.equal(
    r,
    '綁定 8 人（達成 2、進行中 5）・已發被邀請獎勵 2 封、里程碑 1 封・最近 24 小時綁定 3 人・注意：1 件待人工審核',
  );
  assert.equal(referralReportSummary(null), '');
});
