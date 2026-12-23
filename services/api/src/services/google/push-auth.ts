/**
 * Authenticates Cloud Pub/Sub push requests that carry Google Play Real-time Developer Notifications (ADR 0040): the
 * bearer token must be signed by Google and name the audience and the service account set on the push subscription.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export type PushVerifier = (authorization: string | undefined) => Promise<boolean>;

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

export function createPushVerifier(input: {
  audience: string;
  serviceAccountEmail: string;
  keys?: JWTVerifyGetKey;
}): PushVerifier {
  let keys = input.keys;
  return async (authorization) => {
    const token = /^Bearer ([\w.-]+)$/.exec(authorization ?? '')?.[1];
    if (!token) return false;
    keys ??= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: ISSUERS,
        audience: input.audience,
        algorithms: ['RS256'],
      });
      return payload.email === input.serviceAccountEmail && String(payload.email_verified) === 'true';
    } catch {
      return false;
    }
  };
}
