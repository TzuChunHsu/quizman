/**
 * Supabase Auth with asymmetric signing keys (quizman-staging uses ECC P-256, i.e. ES256): the API verifies access
 * tokens against the project's JWKS. These tests serve a local JWKS through a stubbed fetch, so they need no network.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from 'jose';
import { jwksVerifier } from '../src/lib/auth';

const REF = 'abcdefghijklmnopqrst';
const ISSUER = `https://${REF}.supabase.co/auth/v1`;
const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;
const USER = '6f1c1c2e-8a43-4c5e-9d0b-2b7d9b3c4a11';
const SESSION = '0b8f2a4d-6c1e-4f3a-8b5d-1e2f3a4b5c6d';

let signing: CryptoKey;
let other: CryptoKey;
let fetched: string[] = [];

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  signing = pair.privateKey;
  other = (await generateKeyPair('ES256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'staging-key-1', alg: 'ES256', use: 'sig' };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    fetched.push(url);
    if (url !== JWKS_URL) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } });
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

function supabaseToken(claims: Record<string, unknown>, opts: { key?: CryptoKey; iss?: string; exp?: string } = {}) {
  return new SignJWT({ role: 'authenticated', session_id: SESSION, aal: 'aal1', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'staging-key-1', typ: 'JWT' })
    .setSubject(USER)
    .setIssuer(opts.iss ?? ISSUER)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign(opts.key ?? signing);
}

const verifier = () => jwksVerifier({ jwksUrl: JWKS_URL, issuer: ISSUER, audience: 'authenticated' });

describe('Supabase ES256 access tokens', () => {
  it('accepts an anonymous sign-in as a guest, fetching keys from the project JWKS', async () => {
    fetched = [];
    const user = await verifier().verify(await supabaseToken({ is_anonymous: true }));
    expect(user).toEqual({ userId: USER, isGuest: true, sessionId: SESSION });
    expect(fetched).toEqual([JWKS_URL]);
  });

  it('accepts a linked (Google/Apple/Facebook) account as a full player', async () => {
    const user = await verifier().verify(await supabaseToken({ is_anonymous: false, email: 'p@example.com' }));
    expect(user).toEqual({ userId: USER, isGuest: false, sessionId: SESSION, email: 'p@example.com' });
  });

  it('accepts an account bound by email code as a full player (ADR 0049)', async () => {
    const token = await supabaseToken({
      is_anonymous: false,
      email: 'p@example.com',
      app_metadata: { provider: 'email', providers: ['email'] },
    });
    expect(await verifier().verify(token)).toEqual({
      userId: USER,
      isGuest: false,
      sessionId: SESSION,
      email: 'p@example.com',
      providers: ['email'],
    });
  });

  it('rejects tokens from another project, expired tokens and foreign keys', async () => {
    const v = verifier();
    expect(
      await v.verify(await supabaseToken({}, { iss: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co/auth/v1' })),
    ).toBeNull();
    expect(await v.verify(await supabaseToken({}, { exp: '-1m' }))).toBeNull();
    expect(await v.verify(await supabaseToken({}, { key: other }))).toBeNull();
  });

  it('rejects service_role and anon keys even when correctly signed', async () => {
    const v = verifier();
    expect(await v.verify(await supabaseToken({ role: 'service_role' }))).toBeNull();
    expect(await v.verify(await supabaseToken({ role: 'anon' }))).toBeNull();
  });

  it('rejects an HS256 token, so a leaked legacy JWT secret cannot mint sessions', async () => {
    const hs = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(USER)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('legacy-secret-legacy-secret-legacy-secret'));
    expect(await verifier().verify(hs)).toBeNull();
  });
});
