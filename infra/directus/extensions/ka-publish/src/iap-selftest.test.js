import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selftestPath, selftestResult } from './iap-selftest.js';

const report = (over = {}) => ({
  library: 'loaded',
  rootPinned: true,
  realChain: 'OK',
  foreignRoot: 'REJECTED',
  ocsp: 'SKIPPED',
  ...over,
});

test('the signed path carries only a literal online=true or online=false', () => {
  assert.equal(selftestPath(true), '/internal/iap/apple-selftest?online=true');
  assert.equal(selftestPath(false), '/internal/iap/apple-selftest?online=false');
  for (const v of ['true', 1, null, undefined, { url: 'x' }])
    assert.equal(selftestPath(v), '/internal/iap/apple-selftest?online=false');
});

test('a run passes only when the real chain validates, the foreign root is refused and OCSP is OK or skipped', () => {
  assert.equal(selftestResult({ ok: true, status: 200, data: report() }, 12.4).api_status, 'PASSED');
  assert.equal(selftestResult({ ok: true, status: 200, data: report({ ocsp: 'OK' }) }, 1).api_status, 'PASSED');
  assert.equal(
    selftestResult({ ok: true, status: 200, data: report({ ocsp: 'RETRYABLE:X', ocspCategory: 'NETWORK' }) }, 1)
      .api_status,
    'FAILED',
  );
  assert.equal(
    selftestResult({ ok: true, status: 200, data: report({ realChain: 'RETRYABLE:UNEXPECTED_ERROR' }) }, 1).api_status,
    'FAILED',
  );
  assert.equal(selftestResult({ ok: true, status: 200, data: report({ foreignRoot: 'OK' }) }, 1).api_status, 'FAILED');
  assert.equal(selftestResult({ ok: true, status: 200, data: {} }, 1).api_status, 'FAILED');
});

test('the rate limit and API errors are reported as such, with the wall time', () => {
  assert.deepEqual(selftestResult({ ok: false, status: 429, error: { code: 'RATE_LIMITED' } }, 5.6), {
    api_status: 'RATE_LIMITED',
    api_result: { code: 'RATE_LIMITED' },
    wall_ms: 6,
  });
  assert.equal(selftestResult({ ok: false, status: 503, error: { code: 'UNAVAILABLE' } }, 3).api_status, 'ERROR');
  assert.equal(selftestResult({ ok: true, status: 200, data: report() }, -4).wall_ms, 0);
});
