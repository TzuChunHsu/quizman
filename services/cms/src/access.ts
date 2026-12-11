/**
 * Cloudflare Access in front of the CMS. Access adds a signed `Cf-Access-Jwt-Assertion` header to every request it
 * lets through; the Worker checks that header too, so the CMS stays closed even if the Access application is removed
 * or a request reaches the Worker some other way. Without both settings the Worker refuses every request.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface AccessSettings {
  /** e.g. https://quizman.cloudflareaccess.com (Zero Trust → Settings → Team domain) */
  teamDomain: string | undefined;
  /** the Access application's Audience (AUD) tag */
  audience: string | undefined;
}

export type AccessResult = { ok: true; email: string | null } | { ok: false; status: 401 | 503; reason: string };

const keySets = new Map<string, JWTVerifyGetKey>();

export function accessKeys(teamDomain: string): JWTVerifyGetKey {
  let ks = keySets.get(teamDomain);
  if (!ks) {
    ks = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    keySets.set(teamDomain, ks);
  }
  return ks;
}

export function normalizeTeamDomain(v: string | undefined): string | null {
  if (!v) return null;
  const s = v.trim().replace(/\/+$/, '');
  const url = /^https:\/\//.test(s) ? s : `https://${s}`;
  return /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(url) ? url : null;
}

export async function checkAccess(
  req: Request,
  settings: AccessSettings,
  keys: (teamDomain: string) => JWTVerifyGetKey = accessKeys,
): Promise<AccessResult> {
  const team = normalizeTeamDomain(settings.teamDomain);
  if (!team || !settings.audience) return { ok: false, status: 503, reason: 'Cloudflare Access is not configured' };
  const token = req.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return { ok: false, status: 401, reason: 'missing Access token' };
  try {
    const { payload } = await jwtVerify(token, keys(team), {
      issuer: team,
      audience: settings.audience,
      algorithms: ['RS256'],
    });
    return { ok: true, email: typeof payload.email === 'string' ? payload.email : null };
  } catch {
    return { ok: false, status: 401, reason: 'invalid Access token' };
  }
}
