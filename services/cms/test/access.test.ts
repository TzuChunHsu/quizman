import { describe, expect, it } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { checkAccess, normalizeTeamDomain } from '../src/access';

const TEAM = 'https://quizman.cloudflareaccess.com';
const AUD = 'a1b2c3d4e5f6';

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] });
  const sign = (claims: { iss?: string; aud?: string; exp?: string } = {}) =>
    new SignJWT({ email: 'editor@example.com' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(claims.iss ?? TEAM)
      .setAudience(claims.aud ?? AUD)
      .setIssuedAt()
      .setExpirationTime(claims.exp ?? '10m')
      .sign(privateKey);
  return { keys: () => jwks, sign };
}

const req = (token?: string) =>
  new Request('https://quizman-cms-staging.example.workers.dev/admin', {
    headers: token ? { 'Cf-Access-Jwt-Assertion': token } : {},
  });

describe('Cloudflare Access check', () => {
  it('lets a request with a valid Access token through', async () => {
    const { keys, sign } = await setup();
    expect(await checkAccess(req(await sign()), { teamDomain: TEAM, audience: AUD }, keys)).toEqual({
      ok: true,
      email: 'editor@example.com',
    });
  });

  it('refuses everything while Access is not configured (fails closed)', async () => {
    const { keys, sign } = await setup();
    const token = await sign();
    expect(await checkAccess(req(token), { teamDomain: undefined, audience: AUD }, keys)).toMatchObject({
      status: 503,
    });
    expect(await checkAccess(req(token), { teamDomain: TEAM, audience: '' }, keys)).toMatchObject({ status: 503 });
    expect(
      await checkAccess(
        req(token),
        { teamDomain: 'https://REPLACE_ACCESS_TEAM.cloudflareaccess.com', audience: AUD },
        keys,
      ),
    ).toMatchObject({ status: 503 });
  });

  it('refuses a missing token, another application, another team and an expired token', async () => {
    const { keys, sign } = await setup();
    const s = { teamDomain: TEAM, audience: AUD };
    expect(await checkAccess(req(), s, keys)).toMatchObject({ status: 401 });
    expect(await checkAccess(req(await sign({ aud: 'other-app' })), s, keys)).toMatchObject({ status: 401 });
    expect(await checkAccess(req(await sign({ iss: 'https://evil.cloudflareaccess.com' })), s, keys)).toMatchObject({
      status: 401,
    });
    expect(await checkAccess(req(await sign({ exp: '-1m' })), s, keys)).toMatchObject({ status: 401 });
  });

  it('accepts only *.cloudflareaccess.com team domains', () => {
    expect(normalizeTeamDomain('quizman.cloudflareaccess.com/')).toBe(TEAM);
    expect(normalizeTeamDomain('https://evil.example.com')).toBeNull();
    expect(normalizeTeamDomain(undefined)).toBeNull();
  });
});
