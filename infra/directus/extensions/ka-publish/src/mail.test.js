import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mailDraftBody, mailProblems, mailReportSummary } from './mail.js';

const row = {
  id: '6c0b2a8e-3f7b-4a1e-9a0e-2b8f7d1c4e55',
  kind: 'EVENT_REWARD',
  title: '回饋',
  body: '謝謝',
  coins: 100,
  credits: 0,
  audience: 'ALL_REGISTERED',
};

test('a V1 row sends exactly the V1 draft', () => {
  const b = mailDraftBody(row, 'staff');
  assert.equal(b.cohort, undefined);
  assert.equal(b.budgetCoins, undefined);
  assert.deepEqual(b.recipients, []);
  assert.equal(b.editedBy, 'staff');
});

test('a cohort row sends its bounds and budgets as numbers', () => {
  const b = mailDraftBody(
    {
      ...row,
      audience: 'COHORT',
      cohort_min_level: '5',
      cohort_joined_from: '2026-12-01T00:00:00Z',
      budget_coins: '1000',
    },
    'staff',
  );
  assert.deepEqual(b.cohort, { joinedFrom: '2026-12-01T00:00:00.000Z', joinedTo: null, minLevel: 5 });
  assert.equal(b.budgetCoins, 1000);
  assert.equal(b.budgetCredits, undefined);
});

test('problems: empty cohort, cohort on another audience, budgets below one player', () => {
  assert.deepEqual(mailProblems(row), []);
  assert.equal(mailProblems({ ...row, audience: 'COHORT' }).length, 1);
  assert.equal(mailProblems({ ...row, cohort_min_level: 3 }).length, 1);
  assert.equal(mailProblems({ ...row, budget_coins: 50 }).length, 1);
  assert.equal(mailProblems({ ...row, budget_credits: 5 }).length, 1);
  assert.equal(
    mailProblems({
      ...row,
      audience: 'COHORT',
      cohort_joined_from: '2026-12-10T00:00:00Z',
      cohort_joined_to: '2026-12-01T00:00:00Z',
    }).length,
    1,
  );
});

test('the report line reads the API stats', () => {
  const line = mailReportSummary({
    eligible: 10,
    claimed: 4,
    paid: { coins: 400, credits: 0 },
    projected: { coins: 700, credits: 0 },
    budget: { coins: { total: 700, paid: 400, remaining: 300 }, credits: null },
    claimRate: 0.4,
  });
  assert.match(line, /可收到 10 人/);
  assert.match(line, /金幣預算剩 300/);
  assert.match(line, /領取率 40%/);
  assert.equal(mailReportSummary(null), '');
});
