import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { decodeJwt } from 'jose';
import { describe, expect, it } from 'vitest';
import { createLocalAuth } from '../src/dev/local-auth';
import { hs256Verifier } from '../src/lib/auth';

const issuer = 'http://127.0.0.1:8797/auth/v1';
const secret = randomBytes(32).toString('hex');
const password = randomBytes(24).toString('base64url');
const account = { id: randomUUID(), email: 'player1@quizman.test', salt: randomBytes(16).toString('hex') };
const accounts = JSON.stringify([
  { ...account, passwordHash: scryptSync(password, Buffer.from(account.salt, 'hex'), 64).toString('hex') },
]);

function auth() {
  const handle = createLocalAuth({ accounts, issuer, secret });
  return (path: string, method: 'GET' | 'POST', body?: unknown, token?: string) =>
    handle(
      new Request(`${issuer}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
}

async function session(response: Response | undefined) {
  expect(response?.status).toBe(200);
  return (await response!.json()) as { access_token: string; refresh_token: string; user: { id: string } };
}

describe('development password authentication', () => {
  it('issues a short-lived access token the existing API verifier accepts', async () => {
    const request = auth();
    const wrong = await request('/token?grant_type=password', 'POST', { email: account.email, password: 'wrong' });
    expect(wrong?.status).toBe(400);
    expect(await wrong?.json()).toMatchObject({ error_code: 'invalid_credentials' });
    const signedIn = await session(
      await request('/token?grant_type=password', 'POST', { email: account.email, password }),
    );
    const verify = hs256Verifier({ issuer, secret, audience: 'authenticated' });
    const claims = decodeJwt(signedIn.access_token);
    expect(claims.session_id).toMatch(/^[a-f0-9-]{36}$/);
    expect(await verify.verify(signedIn.access_token)).toEqual({
      userId: account.id,
      isGuest: false,
      email: account.email,
      sessionId: claims.session_id,
    });
    expect(claims.exp! - claims.iat!).toBeLessThanOrEqual(900);
    expect(signedIn.user.id).toBe(account.id);
    const user = await request('/user', 'GET', undefined, signedIn.access_token);
    expect(await user?.json()).toMatchObject({ id: account.id, email: account.email, is_anonymous: false });
  });

  it('rotates a refresh token once and revokes the replacement at logout', async () => {
    const request = auth();
    const first = await session(
      await request('/token?grant_type=password', 'POST', { email: account.email, password }),
    );
    const refresh = () => request('/token?grant_type=refresh_token', 'POST', { refresh_token: first.refresh_token });
    const attempts = await Promise.all([refresh(), refresh()]);
    expect(attempts.map((response) => response?.status).sort()).toEqual([200, 400]);
    const next = await session(attempts.find((response) => response?.ok));
    expect(next.refresh_token).not.toBe(first.refresh_token);
    expect((await request('/logout', 'POST', undefined, next.access_token))?.status).toBe(204);
    expect((await request('/user', 'GET', undefined, next.access_token))?.status).toBe(401);
    expect(
      (await request('/token?grant_type=refresh_token', 'POST', { refresh_token: next.refresh_token }))?.status,
    ).toBe(400);
  });

  it('mounts only configured development routes and throttles repeated password failures', async () => {
    const disabled = createLocalAuth({ issuer, secret });
    expect(disabled(new Request(`${issuer}/health`))).toBeUndefined();
    const request = auth();
    expect((await request('/health', 'GET'))?.status).toBe(200);
    expect(request('/signup', 'POST', {})).toBeUndefined();
    expect(request('/admin/users', 'POST', {})).toBeUndefined();
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, () =>
        request('/token?grant_type=password', 'POST', { email: account.email.toUpperCase(), password: 'wrong' }),
      ),
    );
    expect(outcomes.some((response) => response?.status === 429)).toBe(true);
  });
});
