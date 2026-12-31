/**
 * Sign in with Apple token revocation (ADR 0035, migration 0061) against real PostgreSQL, with Apple's endpoints
 * replaced by a local fake. The key pair, the codes, the tokens and the bundle id are synthetic test data.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from 'jose';
import { call, idemKey, publishSynthetic, setup, token, uid, type Harness } from './helpers';
import { createAppleSignInClient, appleSignInConfig, type AppleSignInConfig } from '../src/services/apple/sign-in';
import {
  APPLE_REVOKE_MAX_ATTEMPTS,
  APPLE_REVOKE_RETRY_MS,
  revokeAppleTokensForDeletedAccounts,
} from '../src/services/apple-signin-tokens';
import { processDeletions } from '../src/jobs/tasks';
import { ACCOUNT_RESTORE_MS } from '../src/services/profiles';

const CLIENT_ID = 'com.quizman.app';
const TEAM_ID = 'TEAMID1234';
const KEY_ID = 'KEYID12345';

type AppleCall = { path: string; form: URLSearchParams };
const calls: AppleCall[] = [];
let revokeStatus = 200;
let tokenStatus = 200;
let publicJwk: JWK;
let cfg: AppleSignInConfig;
let h: Harness;

const b64url = (s: string) => Buffer.from(s).toString('base64url');
const idToken = (claims: Record<string, unknown>) =>
  `${b64url(JSON.stringify({ alg: 'RS256' }))}.${b64url(JSON.stringify(claims))}.sig`;

const fakeApple: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const form = new URLSearchParams(String(init?.body ?? ''));
  calls.push({ path: url.pathname, form });
  if (url.origin !== 'https://appleid.apple.com') return new Response('no', { status: 404 });
  if (url.pathname === '/auth/token') {
    if (tokenStatus !== 200) return new Response('{"error":"invalid_grant"}', { status: tokenStatus });
    const code = form.get('code')!;
    return Response.json({
      access_token: 'at',
      refresh_token: `rt-for-${code}`,
      id_token: idToken({ iss: 'https://appleid.apple.com', aud: CLIENT_ID, sub: `apple-${code}` }),
    });
  }
  if (url.pathname === '/auth/revoke') return new Response('', { status: revokeStatus });
  return new Response('no', { status: 404 });
};

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const pkcs8 = Buffer.from((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer).toString(
    'base64',
  );
  publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JWK;
  const pem = `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----`;
  const parsed = appleSignInConfig({
    APPLE_BUNDLE_ID: CLIENT_ID,
    APPLE_TEAM_ID: TEAM_ID,
    APPLE_SIGNIN_KEY_ID: KEY_ID,
    APPLE_SIGNIN_PRIVATE_KEY: pem,
    APPLE_SIGNIN_TOKEN_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'),
  });
  expect(parsed).not.toBeNull();
  cfg = parsed!;
  const start = Date.UTC(2026, 11, 18, 4, 0);
  h = await setup('apple_signin', { start });
  await publishSynthetic(h, { releaseId: 'apple-signin-fixture-release', seq: 1 });
  h.deps.appleSignIn = createAppleSignInClient(cfg, fakeApple, () => h.clock.now());
});
afterAll(async () => h?.close());

async function appleUser() {
  const userId = uid();
  const tok = await token(h, userId, { providers: ['apple'] });
  await call(h, 'GET', '/v1/me', { token: tok });
  return { userId, tok };
}

const sendCode = (tok: string, code: string, idem: string | null = idemKey('apple')) =>
  call(h, 'POST', '/v1/auth/apple/authorization-code', {
    token: tok,
    body: { authorizationCode: code },
    ...(idem ? { idem } : {}),
  });

describe('configuration', () => {
  it('stays off unless every value is present and well formed', () => {
    const ok = {
      APPLE_BUNDLE_ID: CLIENT_ID,
      APPLE_TEAM_ID: TEAM_ID,
      APPLE_SIGNIN_KEY_ID: KEY_ID,
      APPLE_SIGNIN_PRIVATE_KEY: 'pem',
      APPLE_SIGNIN_TOKEN_KEY: Buffer.alloc(32, 1).toString('base64'),
    };
    expect(appleSignInConfig(ok)).not.toBeNull();
    expect(appleSignInConfig({ ...ok, APPLE_SIGNIN_PRIVATE_KEY: undefined })).toBeNull();
    expect(appleSignInConfig({ ...ok, APPLE_TEAM_ID: 'short' })).toBeNull();
    expect(appleSignInConfig({ ...ok, APPLE_SIGNIN_TOKEN_KEY: Buffer.alloc(16, 1).toString('base64') })).toBeNull();
  });
});

describe('authorization code exchange', () => {
  it('exchanges the code with a signed client secret and keeps only the sealed refresh token', async () => {
    const { userId, tok } = await appleUser();
    calls.length = 0;
    const r = await sendCode(tok, 'code-aaaa1111');
    expect(r.status, JSON.stringify(r.body.error)).toBe(200);
    expect(r.body.data).toEqual({ stored: true });

    const sent = calls.find((c) => c.path === '/auth/token')!;
    expect(sent.form.get('client_id')).toBe(CLIENT_ID);
    expect(sent.form.get('grant_type')).toBe('authorization_code');
    const secret = sent.form.get('client_secret')!;
    expect(decodeProtectedHeader(secret)).toMatchObject({ alg: 'ES256', kid: KEY_ID });
    const { payload } = await jwtVerify(secret, await importJWK(publicJwk, 'ES256'), {
      issuer: TEAM_ID,
      audience: 'https://appleid.apple.com',
      subject: CLIENT_ID,
      currentDate: new Date(h.clock.now()),
    });
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(300);

    const [row] = await h.admin<{ apple_sub: string; token_sealed: string; status: string }[]>`
      SELECT apple_sub, token_sealed, status FROM ops.apple_signin_tokens WHERE user_id = ${userId}`;
    expect(row).toMatchObject({ apple_sub: 'apple-code-aaaa1111', status: 'ACTIVE' });
    expect(row!.token_sealed).not.toContain('rt-for');
    expect(await h.deps.appleSignIn!.open(row!.token_sealed)).toBe('rt-for-code-aaaa1111');
  });

  it('needs an Idempotency-Key and replays the stored result without a second exchange', async () => {
    const { tok } = await appleUser();
    const missing = await sendCode(tok, 'code-bbbb2222', null);
    expect(missing.body.error?.code).toBe('VALIDATION_FAILED');
    const key = idemKey('apple');
    expect((await sendCode(tok, 'code-bbbb2222', key)).status).toBe(200);
    calls.length = 0;
    const again = await sendCode(tok, 'code-bbbb2222', key);
    expect(again.status).toBe(200);
    expect(again.headers.get('Idempotent-Replayed')).toBe('true');
    expect(calls).toHaveLength(0);
  });

  it('refuses guests and accounts without Apple, and reports a code Apple rejected', async () => {
    const guest = uid();
    const guestTok = await token(h, guest, { guest: true });
    await call(h, 'GET', '/v1/me', { token: guestTok });
    expect((await sendCode(guestTok, 'code-cccc3333')).body.error?.code).toBe('FORBIDDEN');

    const google = uid();
    const googleTok = await token(h, google, { providers: ['google'] });
    await call(h, 'GET', '/v1/me', { token: googleTok });
    expect((await sendCode(googleTok, 'code-cccc3333')).body.error?.code).toBe('FORBIDDEN');

    const { userId, tok } = await appleUser();
    tokenStatus = 400;
    try {
      expect((await sendCode(tok, 'code-dddd4444')).body.error?.code).toBe('VALIDATION_FAILED');
    } finally {
      tokenStatus = 200;
    }
    const rows = await h.admin`SELECT 1 FROM ops.apple_signin_tokens WHERE user_id = ${userId}`;
    expect(rows).toHaveLength(0);
  });

  it('answers FEATURE_UNAVAILABLE while the Apple secrets are not set', async () => {
    const { tok } = await appleUser();
    const client = h.deps.appleSignIn;
    h.deps.appleSignIn = null;
    try {
      expect((await sendCode(tok, 'code-eeee5555')).body.error?.code).toBe('FEATURE_UNAVAILABLE');
    } finally {
      h.deps.appleSignIn = client;
    }
  });
});

describe('revocation on account deletion', () => {
  it('revokes the token of a deleted account once, clears it, and leaves other accounts alone', async () => {
    const kept = await appleUser();
    expect((await sendCode(kept.tok, 'code-keep6666')).status).toBe(200);
    const gone = await appleUser();
    expect((await sendCode(gone.tok, 'code-gone7777')).status).toBe(200);
    const del = await call(h, 'POST', '/v1/me/delete', { token: gone.tok, body: { confirm: 'DELETE' } });
    expect(del.status, JSON.stringify(del.body.error)).toBe(200);

    // while the account can still be restored it keeps its token (ADR 0050)
    calls.length = 0;
    expect(await revokeAppleTokensForDeletedAccounts(h.api, h.deps.appleSignIn!, h.clock.now())).toEqual({
      revoked: 0,
      failed: 0,
    });
    expect(calls).toHaveLength(0);
    await processDeletions(h.api, h.clock.now() + ACCOUNT_RESTORE_MS);
    const r = await revokeAppleTokensForDeletedAccounts(h.api, h.deps.appleSignIn!, h.clock.now());
    expect(r).toEqual({ revoked: 1, failed: 0 });
    const revoke = calls.find((c) => c.path === '/auth/revoke')!;
    expect(revoke.form.get('token')).toBe('rt-for-code-gone7777');
    expect(revoke.form.get('token_type_hint')).toBe('refresh_token');

    const rows = await h.admin<{ user_id: string; status: string; token_sealed: string | null }[]>`
      SELECT user_id, status, token_sealed FROM ops.apple_signin_tokens WHERE user_id IN (${gone.userId}, ${kept.userId})`;
    expect(rows.find((x) => x.user_id === gone.userId)).toMatchObject({ status: 'REVOKED', token_sealed: null });
    expect(rows.find((x) => x.user_id === kept.userId)).toMatchObject({ status: 'ACTIVE' });
    // nothing left to do on the next tick
    expect(await revokeAppleTokensForDeletedAccounts(h.api, h.deps.appleSignIn!, h.clock.now())).toEqual({
      revoked: 0,
      failed: 0,
    });
  });

  it('retries a failed revocation after the wait and gives up after the attempt limit', async () => {
    const u = await appleUser();
    expect((await sendCode(u.tok, 'code-fail8888')).status).toBe(200);
    await call(h, 'POST', '/v1/me/delete', { token: u.tok, body: { confirm: 'DELETE' } });
    await processDeletions(h.api, h.clock.now() + ACCOUNT_RESTORE_MS);
    revokeStatus = 503;
    try {
      let now = h.clock.now();
      expect(await revokeAppleTokensForDeletedAccounts(h.api, h.deps.appleSignIn!, now)).toEqual({
        revoked: 0,
        failed: 1,
      });
      // within the wait: not tried again
      expect(await revokeAppleTokensForDeletedAccounts(h.api, h.deps.appleSignIn!, now + 60_000)).toEqual({
        revoked: 0,
        failed: 0,
      });
      for (let i = 1; i < APPLE_REVOKE_MAX_ATTEMPTS + 2; i++) {
        now += APPLE_REVOKE_RETRY_MS + 1;
        await revokeAppleTokensForDeletedAccounts(h.api, h.deps.appleSignIn!, now);
      }
      const [row] = await h.admin<{ status: string; revoke_attempts: number; token_sealed: string | null }[]>`
        SELECT status, revoke_attempts, token_sealed FROM ops.apple_signin_tokens WHERE user_id = ${u.userId}`;
      expect(row).toMatchObject({ status: 'FAILED', revoke_attempts: APPLE_REVOKE_MAX_ATTEMPTS });
      expect(row!.token_sealed).not.toBeNull();
    } finally {
      revokeStatus = 200;
    }
    // the deletion itself never waited for Apple
    const [job] = await h.admin<
      { status: string }[]
    >`SELECT status FROM ops.account_deletion_jobs WHERE user_id = ${u.userId}`;
    expect(job?.status).toBe('COMPLETED');
  });
});
