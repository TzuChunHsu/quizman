/** ADR 0040: the Google Play API client and the Pub/Sub push check, against a fake Google (no network, no database). */
import { exportPKCS8, exportJWK, createLocalJWKSet, decodeJwt, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PlayApiError } from '../src/services/google/play-api';
import { createPlayApi, parseServiceAccount } from '../src/services/google/play-api';
import { createPushVerifier } from '../src/services/google/push-auth';

let pem: string;
let pair: Awaited<ReturnType<typeof generateKeyPair>>;
beforeAll(async () => {
  pair = await generateKeyPair('RS256', { extractable: true });
  pem = await exportPKCS8(pair.privateKey);
});

type Call = { url: string; init: RequestInit };
const google = (answer: (url: string) => Response) => {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return url.startsWith('https://oauth2') ? Response.json({ access_token: 'at', expires_in: 3600 }) : answer(url);
  }) as unknown as typeof fetch;
  return { calls, fetcher };
};
const account = () => ({ clientEmail: 'svc@p.iam.gserviceaccount.com', privateKeyPem: pem });

describe('Google Play API client', () => {
  it('signs in once with the service account and reads a purchase by its token', async () => {
    const g = google(() => Response.json({ orderId: 'GPA.1' }));
    const api = createPlayApi('org.quizman.android', account(), g.fetcher);
    expect(await api.getPurchase('tok/1')).toEqual({ orderId: 'GPA.1' });
    await api.acknowledge('gems.100', 'tok/1');
    expect(g.calls.map((c) => c.url)).toEqual([
      'https://oauth2.googleapis.com/token',
      'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/org.quizman.android/purchases/productsv2/tokens/tok%2F1',
      'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/org.quizman.android/purchases/products/gems.100/tokens/tok%2F1:acknowledge',
    ]);
    const assertion = new URLSearchParams(String(g.calls[0]!.init.body)).get('assertion')!;
    expect(decodeJwt(assertion)).toMatchObject({
      iss: 'svc@p.iam.gserviceaccount.com',
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/androidpublisher',
    });
    expect((g.calls[1]!.init.headers as Record<string, string>).Authorization).toBe('Bearer at');
  });

  it('pages voided purchases', async () => {
    const g = google((url) =>
      url.includes('token=n2')
        ? Response.json({ voidedPurchases: [{ orderId: 'b' }] })
        : Response.json({ voidedPurchases: [{ orderId: 'a' }], tokenPagination: { nextPageToken: 'n2' } }),
    );
    const api = createPlayApi('p.q', account(), g.fetcher);
    const first = await api.listVoided(5);
    expect(first).toEqual({ purchases: [{ orderId: 'a' }], next: 'n2' });
    expect(await api.listVoided(5, first.next)).toEqual({ purchases: [{ orderId: 'b' }], next: null });
  });

  it.each([
    [404, 'NOT_FOUND'],
    [410, 'NOT_FOUND'],
    [401, 'REJECTED'],
    [429, 'RETRYABLE'],
    [503, 'RETRYABLE'],
  ] as const)('answer %s is %s', async (status, kind) => {
    const api = createPlayApi('p.q', account(), google(() => new Response('{}', { status })).fetcher);
    await expect(api.getPurchase('t')).rejects.toMatchObject({ kind, status } satisfies Partial<PlayApiError>);
  });

  it('reads only a real service account key file', () => {
    const file = { client_email: 'a@b', private_key: pem };
    expect(parseServiceAccount(JSON.stringify(file))).toEqual({ clientEmail: 'a@b', privateKeyPem: pem });
    for (const bad of [undefined, '', 'x', '{}', JSON.stringify({ ...file, private_key: 'nope' })])
      expect(parseServiceAccount(bad)).toBeNull();
  });
});

describe('Pub/Sub push check', () => {
  const claims = { email: 'push@p.iam.gserviceaccount.com', email_verified: true };
  const sign = (payload: Record<string, unknown>, aud = 'https://api/webhooks/google', key = pair.privateKey) =>
    new SignJWT(payload)
      .setProtectedHeader({ alg: 'RS256', kid: 'k' })
      .setIssuer('https://accounts.google.com')
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(key);

  it('accepts only a token Google signed for this endpoint and service account', async () => {
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256' }] });
    const check = createPushVerifier({
      audience: 'https://api/webhooks/google',
      serviceAccountEmail: claims.email,
      keys,
    });
    expect(await check(`Bearer ${await sign(claims)}`)).toBe(true);
    const other = await generateKeyPair('RS256');
    for (const bad of [
      undefined,
      'Bearer x',
      await sign(claims),
      `Bearer ${await sign(claims, 'https://elsewhere')}`,
      `Bearer ${await sign({ ...claims, email: 'someone@else' })}`,
      `Bearer ${await sign({ ...claims, email_verified: false })}`,
      `Bearer ${await sign(claims, undefined, other.privateKey)}`,
    ])
      expect(await check(bad)).toBe(false);
  });
});
