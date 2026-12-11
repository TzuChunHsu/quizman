import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configAfterSave, configProblem } from './config.js';

const rows = [
  { group: 'topic', overrides: { questionCount: 10 } },
  { group: 'room', overrides: {} },
  { group: 'pvp', overrides: null },
];

test('an update replaces only the edited group and leaves empty groups out', () => {
  assert.deepEqual(configAfterSave(rows, ['room'], { overrides: { countdownMs: 5000 } }), {
    topic: { questionCount: 10 },
    room: { countdownMs: 5000 },
  });
  assert.deepEqual(configAfterSave(rows, ['topic'], { overrides: {} }), {});
  assert.deepEqual(configAfterSave(rows, ['topic'], { change_reason: 'x' }), { topic: { questionCount: 10 } });
});

test('a create adds its own group', () => {
  assert.deepEqual(configAfterSave(rows, [], { group: 'xp', overrides: { perWin: 1 } }), {
    topic: { questionCount: 10 },
    xp: { perWin: 1 },
  });
});

test('errors become one message with each path', () => {
  assert.equal(configProblem({ ok: true, errors: [] }), null);
  const m = configProblem({ ok: false, errors: [{ path: 'topic.questionCount', message: 'Invalid input' }] });
  assert.match(m, /未儲存/);
  assert.match(m, /topic\.questionCount：Invalid input/);
});
