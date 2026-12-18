/**
 * App Store Server API client (ADR 0032, task IAP-04): the three calls the native purchase path needs.
 *
 *   - getTransactionInfo: Apple's signed transaction for one transaction id (reconciliation of held purchases).
 *   - getNotificationHistory: Server Notifications V2 that Apple sent, or tried to send, in a time window
 *     (reconciliation of notifications this API never received).
 *   - requestTestNotification: asks Apple to send a TEST notification (setup check from the CMS).
 *
 * Why not the official library's AppStoreServerAPIClient: it reaches the network through node-fetch and signs with
 * jsonwebtoken (Node's crypto.createSign), neither of which is a supported path in workerd. This client uses the
 * Workers fetch and Web Crypto ECDSA P-256 only to authenticate the request (Apple's documented ES256 bearer token).
 * Everything Apple returns that carries a purchase is a signed payload, and the caller verifies it with the official
 * verifier (./verifier.ts); nothing here is trusted because it came over this connection.
 *
 * The signing key (a .p8 from App Store Connect), its key id and the issuer id are Worker secrets, never CMS settings
 * (ADR 0030 §7). When they are absent, no client is built and the features that need it stay off.
 */
import type { AppleEnvironment } from './verifier';

export interface AppStoreServerApiConfig {
  keyId: string;
  issuerId: string;
  /** PKCS#8 PEM of the App Store Connect in-app purchase key (.p8) */
  privateKeyPem: string;
  bundleId: string;
  environment: AppleEnvironment;
}

export interface NotificationHistoryPage {
  signedPayloads: string[];
  hasMore: boolean;
  paginationToken: string | null;
}

/** RETRYABLE: Apple or the network failed (try later). REJECTED: Apple refused the request (fix the setup). */
export class AppStoreServerApiError extends Error {
  constructor(
    readonly kind: 'RETRYABLE' | 'REJECTED' | 'NOT_FOUND',
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AppStoreServerApiError';
  }
}

export interface AppStoreServerApi {
  readonly environment: AppleEnvironment;
  getTransactionInfo(transactionId: string): Promise<string>;
  getNotificationHistory(input: {
    startMs: number;
    endMs: number;
    paginationToken?: string | null;
  }): Promise<NotificationHistoryPage>;
  requestTestNotification(): Promise<string>;
}

export const APPLE_API_HOSTS: Record<AppleEnvironment, string> = {
  Production: 'https://api.storekit.itunes.apple.com',
  Sandbox: 'https://api.storekit-sandbox.itunes.apple.com',
};

/** Apple accepts tokens valid for at most 60 minutes; ours live 10 minutes and are renewed a minute early. */
const TOKEN_TTL_S = 600;
const REQUEST_TIMEOUT_MS = 10_000;

const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const b64urlText = (text: string) => b64url(new TextEncoder().encode(text));

function pemToPkcs8(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) throw new Error('App Store Server API key is not a PKCS#8 PEM');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

/** Validate the configuration and import the key once. Throws on a malformed configuration (deploy-time error). */
export async function createAppStoreServerApi(
  cfg: AppStoreServerApiConfig,
  fetcher: typeof fetch = fetch,
  clock: () => number = Date.now,
): Promise<AppStoreServerApi> {
  if (!/^[A-Z0-9]{10}$/.test(cfg.keyId)) throw new Error('App Store Server API key id must be 10 characters');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cfg.issuerId))
    throw new Error('App Store Server API issuer id must be a UUID');
  if (!/^[A-Za-z0-9.-]{3,155}$/.test(cfg.bundleId)) throw new Error('invalid bundle id');
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(cfg.privateKeyPem),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  let cachedToken: { value: string; expiresAt: number } | null = null;

  async function token(): Promise<string> {
    const nowS = Math.floor(clock() / 1000);
    if (cachedToken && cachedToken.expiresAt - 60 > nowS) return cachedToken.value;
    const header = b64urlText(JSON.stringify({ alg: 'ES256', kid: cfg.keyId, typ: 'JWT' }));
    const payload = b64urlText(
      JSON.stringify({
        iss: cfg.issuerId,
        iat: nowS,
        exp: nowS + TOKEN_TTL_S,
        aud: 'appstoreconnect-v1',
        bid: cfg.bundleId,
      }),
    );
    // Web Crypto returns the IEEE P1363 r||s form, which is the JWS ES256 signature format
    const sig = new Uint8Array(
      await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        new TextEncoder().encode(`${header}.${payload}`),
      ),
    );
    cachedToken = { value: `${header}.${payload}.${b64url(sig)}`, expiresAt: nowS + TOKEN_TTL_S };
    return cachedToken.value;
  }

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetcher(`${APPLE_API_HOSTS[cfg.environment]}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${await token()}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      throw new AppStoreServerApiError('RETRYABLE', 0, `App Store Server API unreachable: ${(e as Error).name}`);
    }
    if (res.status === 404) throw new AppStoreServerApiError('NOT_FOUND', 404, 'not found at Apple');
    if (res.status === 429 || res.status >= 500)
      throw new AppStoreServerApiError('RETRYABLE', res.status, `App Store Server API answered ${res.status}`);
    if (!res.ok)
      throw new AppStoreServerApiError('REJECTED', res.status, `App Store Server API answered ${res.status}`);
    try {
      return (await res.json()) as T;
    } catch {
      throw new AppStoreServerApiError('RETRYABLE', res.status, 'App Store Server API sent invalid JSON');
    }
  }

  return {
    environment: cfg.environment,
    async getTransactionInfo(transactionId) {
      if (!/^[0-9A-Za-z._-]{1,128}$/.test(transactionId)) throw new Error('invalid transaction id');
      const out = await call<{ signedTransactionInfo?: unknown }>(
        'GET',
        `/inApps/v1/transactions/${encodeURIComponent(transactionId)}`,
      );
      if (typeof out.signedTransactionInfo !== 'string')
        throw new AppStoreServerApiError('RETRYABLE', 200, 'App Store Server API sent no signed transaction');
      return out.signedTransactionInfo;
    },
    async getNotificationHistory({ startMs, endMs, paginationToken }) {
      if (!(Number.isSafeInteger(startMs) && Number.isSafeInteger(endMs) && startMs < endMs))
        throw new Error('invalid notification history window');
      const query = paginationToken ? `?paginationToken=${encodeURIComponent(paginationToken)}` : '';
      const out = await call<{
        notificationHistory?: { signedPayload?: unknown }[];
        hasMore?: unknown;
        paginationToken?: unknown;
      }>('POST', `/inApps/v1/notifications/history${query}`, { startDate: startMs, endDate: endMs });
      return {
        signedPayloads: (out.notificationHistory ?? [])
          .map((n) => n?.signedPayload)
          .filter((p): p is string => typeof p === 'string'),
        hasMore: out.hasMore === true,
        paginationToken: typeof out.paginationToken === 'string' ? out.paginationToken : null,
      };
    },
    async requestTestNotification() {
      const out = await call<{ testNotificationToken?: unknown }>('POST', '/inApps/v1/notifications/test');
      if (typeof out.testNotificationToken !== 'string')
        throw new AppStoreServerApiError('RETRYABLE', 200, 'App Store Server API sent no test token');
      return out.testNotificationToken;
    },
  };
}
