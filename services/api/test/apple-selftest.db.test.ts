/**
 * GET /internal/iap/apple-selftest (ADR 0030) through the real app: CMS signature only, no caller input besides
 * `online`, a rate limit on the online mode, and a failing Apple library never takes the rest of the API down.
 * No test here reaches Apple's network: the online mode is only exercised up to its rate limit.
 */
import { signRequest } from '@ka/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { APPLE_SELFTEST_ONLINE_LIMIT, APPLE_SELFTEST_ONLINE_WINDOW_MS } from '../src/routes/internal';
import { resetAppleLibraryForTests } from '../src/services/apple/verifier';
import { call, publishSynthetic, SECRETS, setup, signedCall, token, uid, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup('apple_selftest');
  await publishSynthetic(h, { releaseId: 'r-selftest-1', seq: 1 });
}, 60_000);
afterAll(async () => h?.close());
afterEach(() => {
  vi.doUnmock('@apple/app-store-server-library');
  resetAppleLibraryForTests();
});

const PATH = '/internal/iap/apple-selftest';
const selftest = (query = '', secret = SECRETS.publishSigning) =>
  signedCall(h, 'GET', `${PATH}${query}`, undefined, secret);

async function signedAt(path: string, ts: number, sent = path) {
  const sig = await signRequest(SECRETS.publishSigning, 'GET', path, '', ts);
  const res = await h.app.request(sent, { headers: { 'X-KA-Timestamp': String(ts), 'X-KA-Signature': sig } });
  return res.status;
}

describe('Apple self-test route', () => {
  it('runs offline with the CMS signature and reports the leaf validity', async () => {
    const r = await selftest();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data).toMatchObject({
      library: 'loaded',
      rootPinned: true,
      realChain: 'OK',
      foreignRoot: 'REJECTED',
      ocsp: 'SKIPPED',
      ocspCategory: null,
      leafValidUntil: '2027-10-13T17:47:23.000Z',
      leafExpired: false,
    });
    expect((await selftest('?online=false')).status).toBe(200);
  });

  it('refuses unsigned, wrongly signed, expired, replayed-with-another-query and player requests', async () => {
    expect((await selftest('', 'wrong-secret')).status).toBe(401);
    // the realtime service key is not the CMS key
    expect((await selftest('', SECRETS.serviceSigning)).status).toBe(401);
    expect((await h.app.request(PATH)).status).toBe(401);
    const now = h.clock.now();
    expect(await signedAt(PATH, now - 6 * 60_000)).toBe(401);
    expect(await signedAt(PATH, now + 6 * 60_000)).toBe(401);
    // the signature covers the query: a signed offline call cannot be turned into an online one
    expect(await signedAt(`${PATH}?online=false`, now, `${PATH}?online=true`)).toBe(401);
    const tok = await token(h, uid());
    const player = await call(h, 'GET', PATH, { token: tok });
    expect(player.status).toBe(401);
  });

  it('accepts no input other than online=true or online=false', async () => {
    for (const q of [
      '?online=yes',
      '?online=1',
      '?online=true&online=false',
      '?online=false&root=MIIB',
      '?url=http://127.0.0.1/ocsp',
      '?date=2030-01-01',
    ]) {
      const r = await selftest(q);
      expect(`${q} → ${r.status}`).toBe(`${q} → 400`);
    }
  });

  it('limits the online mode before anything reaches Apple', async () => {
    const window = new Date(
      Math.floor(h.clock.now() / APPLE_SELFTEST_ONLINE_WINDOW_MS) * APPLE_SELFTEST_ONLINE_WINDOW_MS,
    );
    await h.admin`INSERT INTO ops.rate_limits (actor, bucket, window_start, hits)
      VALUES ('cms', 'iap.selftest.online', ${window}, ${APPLE_SELFTEST_ONLINE_LIMIT})
      ON CONFLICT (actor, bucket, window_start) DO UPDATE SET hits = EXCLUDED.hits`;
    const r = await selftest('?online=true');
    expect(r.status).toBe(429);
    // the offline mode is not limited
    expect((await selftest()).status).toBe(200);
  });

  it('a library that fails to load or initialise affects only the self-test, and recovers', async () => {
    for (const [broken, expectReport] of [
      [
        () => {
          throw new Error('dynamic import failed');
        },
        false,
      ],
      [
        () => ({
          Environment: { PRODUCTION: 'Production', SANDBOX: 'Sandbox' },
          SignedDataVerifier: class {
            constructor() {
              throw new Error('init failed: secret material /x/y');
            }
          },
          VerificationException: class extends Error {},
          VerificationStatus: {},
        }),
        true,
      ],
    ] as const) {
      resetAppleLibraryForTests();
      vi.doMock('@apple/app-store-server-library', broken);
      const r = await selftest();
      if (expectReport) {
        // the module loaded but cannot build a verifier: the report says so instead of a pass
        expect(r.status).toBe(200);
        expect(r.body.data.realChain).toBe('RETRYABLE:UNEXPECTED_ERROR');
        expect(r.body.data.foreignRoot).toBe('RETRYABLE:UNEXPECTED_ERROR');
      } else expect(r.status).toBe(503);
      expect(JSON.stringify(r.body)).not.toMatch(/secret material|\/x\/y|dynamic import failed/);
      // the rest of the API keeps answering
      expect((await h.app.request('/health')).status).toBe(200);
      const tok = await token(h, uid());
      expect((await call(h, 'GET', '/v1/me', { token: tok })).status).toBe(200);
      vi.doUnmock('@apple/app-store-server-library');
      resetAppleLibraryForTests();
    }
    expect((await selftest()).status).toBe(200);
  });
});
