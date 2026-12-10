/** HMAC signing for service-to-service calls (publish API, DO settlement, WS tickets). Web Crypto only. */
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function key(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function hmacHex(secret: string, data: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Signed request: signature = HMAC(secret, `${timestamp}.${method}.${path}.${sha256(body)}`).
 * Receivers reject timestamps older than maxSkewMs (replay window) and dedupe by idempotency key/release id.
 */
export async function signRequest(
  secret: string,
  method: string,
  path: string,
  body: string,
  timestamp: number,
): Promise<string> {
  const bodyHash = await sha256(body);
  return hmacHex(secret, `${timestamp}.${method.toUpperCase()}.${path}.${bodyHash}`);
}

export async function verifySignedRequest(
  secret: string,
  method: string,
  path: string,
  body: string,
  timestamp: number,
  signature: string,
  now: number,
  maxSkewMs = 300_000,
): Promise<boolean> {
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > maxSkewMs) return false;
  const expected = await signRequest(secret, method, path, body, timestamp);
  return timingSafeEqualHex(expected, signature);
}

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compact signed token: base64url(json).base64url(hmac). Used for short-lived, scoped WS tickets. */
export async function signToken(secret: string, claims: Record<string, unknown>): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body));
  return `${body}.${b64url(new Uint8Array(sig))}`;
}

export async function verifyToken<T extends { exp: number }>(
  secret: string,
  token: string,
  now: number,
): Promise<T | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', await key(secret), fromB64url(sig), enc.encode(body));
  if (!ok) return null;
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(body))) as T;
  if (typeof claims.exp !== 'number' || claims.exp < now) return null;
  return claims;
}

export function randomHex(bytes = 16): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
