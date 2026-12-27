import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishReport, refusedContent, reviewText } from './publish-report.js';

const ok = {
  releaseId: 'qm-1',
  status: 'VERIFIED',
  warnings: [
    '10000 AI questions go live without human review (flags.aiQuestionsLive, ADR 0038); 7286 of them in ranked play (ADR 0039, ADR 0041)',
    'topic tea-coffee MULTIPLE_CHOICE/EASY: 55 fact families < 60 — mode not opened',
    'topic tea-coffee MULTIPLE_CHOICE/NORMAL: 51 fact families < 60 — mode not opened',
    'ranked TEXT_ENTRY: 0 eligible < 600 — queue stays closed for this mode',
    'ranked TEXT_ENTRY: category life: 0 eligible < 120 weighted share (repeats sooner)',
    'cosmetic nameplate-common-016 v1: slice_right is 24150 bytes, over the 20000 warning size',
    'cosmetic nameplate-common-018 v1: slice_right is 20094 bytes, over the 20000 warning size',
    'something new nobody translated',
  ],
  rankedReady: {
    MULTIPLE_CHOICE: { unique: 7286, need: 600, ok: true, short: [] },
    TEXT_ENTRY: { unique: 0, need: 600, ok: false, short: ['x'] },
  },
};

test('a publish reads as a short list in Chinese', () => {
  const text = publishReport(ok, { topicNames: new Map([['tea-coffee', '茶咖鑑賞']]) });
  assert.match(text, /^發布成功/);
  assert.match(text, /題目上線 10000 題，其中 7286 題可以進排位/);
  assert.match(text, /✓ 選擇題排位開放，可用 7286 題/);
  assert.match(text, /－ 打字題排位不開放：目前 0 題，至少要 600 題/);
  assert.match(text, /茶咖鑑賞：選擇題簡單差 5 題、選擇題普通差 9 題/);
  assert.match(text, /2 個圖檔比建議大小略大/);
  // a finding this file does not know yet is still shown
  assert.match(text, /！ something new nobody translated/);
  assert.ok(text.split('\n').length <= 10);
});

test('a refused publish says that nothing changed and why', () => {
  const text = publishReport({
    code: 'VALIDATION_FAILED',
    message: 'release rejected',
    details: { errors: ['a', 'b'] },
  });
  assert.match(text, /^發布失敗，玩家看到的內容沒有改變。/);
  assert.match(text, /✗ a\n✗ b$/);
  assert.match(publishReport({ error: '送審後有人改過內容' }), /送審後有人改過內容/);
  assert.match(publishReport({ code: 'CONFLICT', message: 'active release changed' }), /改回草稿，再送審一次/);
});

test('the review says what goes live, what it replaces and whether the authenticator is needed', () => {
  const base = { counts: { questions: 7000, topics: 24, media: 3 }, changedGroups: [], highRisk: false };
  const plain = reviewText({ ...base, questionsTooLong: 2608 }, { current: 'qm-old' });
  assert.match(plain, /^這次會上線：主題 24、題目 7000\n取代目前的版本：qm-old/);
  assert.match(plain, /2608 題太長，不會上線/);
  assert.match(plain, /不需要驗證器/);
  const risky = reviewText(
    { ...base, changedGroups: ['flags'], highRisk: true },
    { groupNames: { flags: '功能開關' } },
  );
  assert.match(risky, /有改到的設定：功能開關/);
  assert.match(risky, /驗證器 App 的 6 位數字/);
});

test('content the game would refuse is named at review; a service that does not answer is not a refusal', () => {
  const why = refusedContent({
    ok: true,
    data: { ok: false, errors: ['achievements: login_7 requires a new version'] },
  });
  assert.match(why, /✗ achievements: login_7/);
  assert.equal(refusedContent({ ok: true, data: { ok: true, errors: [] } }), null);
  assert.equal(refusedContent({ ok: false }), null);
});
