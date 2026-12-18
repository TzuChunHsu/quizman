/**
 * The App Store Server API client (IAP-04, ADR 0032) and the Apple runtime wiring. The client authenticates with an
 * ES256 JWT signed by Web Crypto; responses are not trusted here (callers verify every signed payload with the
 * official library). Runtime: nothing is built until first use, missing settings switch features off, and a failed
 * verifier creation is reported as retryable, never as a verdict.
 */
import { describe, expect, it } from 'vitest';
import type { AppStoreServerApiError } from '../src/services/apple/server-api';
import { APPLE_API_HOSTS, createAppStoreServerApi } from '../src/services/apple/server-api';
import { appleRuntime, lazyAppleVerifier } from '../src/services/apple/runtime';
import type { AppleVerifier } from '../src/services/apple/verifier';

async function keyPair() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  const b64 = Buffer.from(pkcs8)
    .toString('base64')
    .replace(/(.{64})/g, '$1\n');
  return { pem: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`, publicKey: pair.publicKey };
}

const cfg = (pem: string) => ({
  keyId: 'ABC123DEFG',
  issuerId: '57246542-96fe-1a63-e053-0824d011072a',
  privateKeyPem: pem,
  bundleId: 'com.quizman.app',
  environment: 'Sandbox' as const,
});

type Seen = { url: string; init: RequestInit };
const fetcher = (seen: Seen[], respond: (url: string) => Response | Promise<Response>) =>
  (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return respond(url);
  }) as unknown as typeof fetch;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('App Store Server API client', () => {
  it('signs an ES256 token with the documented claims, caches it, and renews it before it expires', async () => {
    const { pem, publicKey } = await keyPair();
    const seen: Seen[] = [];
    let now = 1_800_000_000_000;
    const api = await createAppStoreServerApi(
      cfg(pem),
      fetcher(seen, () => json(200, { signedTransactionInfo: 'signed.tx.info' })),
      () => now,
    );
    expect(await api.getTransactionInfo('2000000123456789')).toBe('signed.tx.info');
    expect(seen[0]!.url).toBe(`${APPLE_API_HOSTS.Sandbox}/inApps/v1/transactions/2000000123456789`);
    const auth = new Headers(seen[0]!.init.headers).get('authorization')!;
    const [h, p, s] = auth.replace('Bearer ', '').split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toEqual({
      alg: 'ES256',
      kid: 'ABC123DEFG',
      typ: 'JWT',
    });
    const claims = JSON.parse(Buffer.from(p!, 'base64url').toString());
    expect(claims).toEqual({
      iss: '57246542-96fe-1a63-e053-0824d011072a',
      iat: 1_800_000_000,
      exp: 1_800_000_600,
      aud: 'appstoreconnect-v1',
      bid: 'com.quizman.app',
    });
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      Buffer.from(s!, 'base64url'),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(valid).toBe(true);

    now += 60_000;
    await api.getTransactionInfo('1');
    expect(new Headers(seen[1]!.init.headers).get('authorization')).toBe(auth);
    now += 500_000; // inside the last minute of the token's life
    await api.getTransactionInfo('1');
    expect(new Headers(seen[2]!.init.headers).get('authorization')).not.toBe(auth);
  });

  it('maps Apple answers: 404 not found, 429 and 5xx retryable, other 4xx rejected, network failure retryable', async () => {
    const { pem } = await keyPair();
    const answer = async (status: number | 'throw') =>
      createAppStoreServerApi(cfg(pem), (async () => {
        if (status === 'throw') throw new TypeError('network');
        return json(status, {});
      }) as unknown as typeof fetch).then((api) =>
        api.getTransactionInfo('1').catch((e: AppStoreServerApiError) => [e.kind, e.status]),
      );
    expect(await answer(404)).toEqual(['NOT_FOUND', 404]);
    expect(await answer(429)).toEqual(['RETRYABLE', 429]);
    expect(await answer(503)).toEqual(['RETRYABLE', 503]);
    expect(await answer(401)).toEqual(['REJECTED', 401]);
    expect(await answer('throw')).toEqual(['RETRYABLE', 0]);
    expect(await answer(200)).toEqual(['RETRYABLE', 200]); // a 200 without a signed transaction
  });

  it('reads notification history pages and refuses malformed settings before any request', async () => {
    const { pem } = await keyPair();
    const seen: Seen[] = [];
    const api = await createAppStoreServerApi(
      { ...cfg(pem), environment: 'Production' },
      fetcher(seen, () =>
        json(200, { notificationHistory: [{ signedPayload: 'a.b.c' }, {}], hasMore: true, paginationToken: 'p2' }),
      ),
    );
    expect(await api.getNotificationHistory({ startMs: 1, endMs: 2, paginationToken: 'p 1' })).toEqual({
      signedPayloads: ['a.b.c'],
      hasMore: true,
      paginationToken: 'p2',
    });
    expect(seen[0]!.url).toBe(`${APPLE_API_HOSTS.Production}/inApps/v1/notifications/history?paginationToken=p%201`);
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual({ startDate: 1, endDate: 2 });
    await expect(api.getTransactionInfo('../x')).rejects.toThrow('invalid transaction id');

    await expect(createAppStoreServerApi({ ...cfg(pem), keyId: 'short' })).rejects.toThrow('10 characters');
    await expect(createAppStoreServerApi({ ...cfg(pem), issuerId: 'nope' })).rejects.toThrow('UUID');
    await expect(createAppStoreServerApi({ ...cfg('not a key') })).rejects.toThrow();
  });
});

describe('Apple runtime', () => {
  it('builds nothing without a bundle id, and no Production verifier without the App Apple ID', async () => {
    const none = appleRuntime({}, 'PRODUCTION', true);
    expect(none.verifier).toBeNull();
    expect(none.sandboxVerifier).toBeNull();
    expect(await none.serverApi('Production')).toBeNull();

    const noId = appleRuntime({ APPLE_BUNDLE_ID: 'com.quizman.app' }, 'PRODUCTION', true);
    expect(noId.verifier).toBeNull();
    expect(noId.sandboxVerifier?.environment).toBe('Sandbox');

    const prod = appleRuntime(
      { APPLE_BUNDLE_ID: 'com.quizman.app', APPLE_APP_APPLE_ID: '1234567890' },
      'PRODUCTION',
      true,
    );
    expect(prod.verifier?.environment).toBe('Production');
    expect(prod.sandboxVerifier?.environment).toBe('Sandbox');

    const sb = appleRuntime({ APPLE_BUNDLE_ID: 'com.quizman.app' }, 'SANDBOX', true);
    expect(sb.verifier?.environment).toBe('Sandbox');
    expect(sb.sandboxVerifier).toBeNull();
  });

  it('creates API clients only with every key setting, never a Production client in a Sandbox deployment', async () => {
    const { pem } = await keyPair();
    const env = {
      APPLE_BUNDLE_ID: 'com.quizman.app',
      APPLE_IAP_KEY_ID: 'ABC123DEFG',
      APPLE_IAP_ISSUER_ID: '57246542-96fe-1a63-e053-0824d011072a',
      APPLE_IAP_PRIVATE_KEY: pem,
    };
    const sb = appleRuntime(env, 'SANDBOX', true);
    expect((await sb.serverApi('Sandbox'))?.environment).toBe('Sandbox');
    expect(await sb.serverApi('Production')).toBeNull();
    expect(
      await appleRuntime({ ...env, APPLE_IAP_PRIVATE_KEY: undefined }, 'SANDBOX', true).serverApi('Sandbox'),
    ).toBeNull();
    expect(
      await appleRuntime({ ...env, APPLE_IAP_PRIVATE_KEY: 'garbage' }, 'SANDBOX', true).serverApi('Sandbox'),
    ).toBeNull();
  });

  it('a verifier that cannot be created answers RETRYABLE and is created again on the next call', async () => {
    let calls = 0;
    const real: AppleVerifier = {
      environment: 'Sandbox',
      verifyTransaction: async () => ({ ok: false, kind: 'REJECTED', status: 'real' }),
      verifyNotification: async () => ({ ok: false, kind: 'REJECTED', status: 'real' }),
    };
    const lazy = lazyAppleVerifier('Sandbox', async () => {
      calls++;
      if (calls === 1) throw new Error('library failed to load');
      return real;
    });
    expect(await lazy.verifyTransaction('x')).toEqual({ ok: false, kind: 'RETRYABLE', status: 'VERIFIER_UNAVAILABLE' });
    expect(await lazy.verifyTransaction('x')).toEqual({ ok: false, kind: 'REJECTED', status: 'real' });
    expect(await lazy.verifyAppTransaction!('x')).toEqual({ ok: false, kind: 'RETRYABLE', status: 'UNSUPPORTED' });
    expect(calls).toBe(2);
  });
});
