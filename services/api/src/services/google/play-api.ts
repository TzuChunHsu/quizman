/**
 * Google Play Developer API client (ADR 0040): the calls the Android purchase path needs, over the Workers fetch.
 *
 *   - getPurchase: purchases.productsv2.getproductpurchasev2, the state of one one-time purchase by its token.
 *   - acknowledge: purchases.products.acknowledge, after the grant. Google refunds a purchase that nobody acknowledged
 *     within three days, so only a granted purchase is acknowledged and a held one returns the player's money by itself.
 *   - listVoided: purchases.voidedpurchases.list, refunds and chargebacks of the last days (hourly sweep).
 *
 * The request is authenticated with a service account (JWT bearer grant, RS256 through jose). Its key is a Worker
 * secret, never a CMS setting. Google's answer over this connection is the proof of purchase: a purchase token from the
 * app is only an address to look up.
 */
import { importPKCS8, SignJWT } from 'jose';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const REQUEST_TIMEOUT_MS = 10_000;

export interface ServiceAccount {
  clientEmail: string;
  privateKeyPem: string;
}

/** RETRYABLE: Google or the network failed (try later). REJECTED: Google refused the request (fix the setup). */
export class PlayApiError extends Error {
  constructor(
    readonly kind: 'RETRYABLE' | 'REJECTED' | 'NOT_FOUND',
    readonly status: number,
  ) {
    super(`Google Play API: ${kind} (${status})`);
    this.name = 'PlayApiError';
  }
}

/** The fields of ProductPurchaseV2 this app reads. */
export interface PlayPurchase {
  productLineItem?: { productId?: string; productOfferDetails?: { quantity?: number } }[];
  purchaseStateContext?: { purchaseState?: string };
  /** present only for a purchase by a licence tester */
  testPurchaseContext?: unknown;
  orderId?: string;
  obfuscatedExternalAccountId?: string;
  purchaseCompletionTime?: string;
  acknowledgementState?: string;
}

export interface VoidedPurchase {
  purchaseToken?: string;
  orderId?: string;
  voidedTimeMillis?: string;
}

export interface PlayApi {
  readonly packageName: string;
  getPurchase(token: string): Promise<PlayPurchase>;
  acknowledge(productId: string, token: string): Promise<void>;
  listVoided(startMs: number, pageToken?: string | null): Promise<{ purchases: VoidedPurchase[]; next: string | null }>;
}

/** Reads a service account key file (the JSON Google Cloud downloads). Null when it is not one. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw?.trim()) return null;
  try {
    const j = JSON.parse(raw) as { client_email?: unknown; private_key?: unknown };
    return typeof j.client_email === 'string' &&
      typeof j.private_key === 'string' &&
      j.private_key.includes('PRIVATE KEY')
      ? { clientEmail: j.client_email, privateKeyPem: j.private_key }
      : null;
  } catch {
    return null;
  }
}

export function createPlayApi(
  packageName: string,
  account: ServiceAccount,
  fetcher: typeof fetch = (...a) => fetch(...a),
  now: () => number = Date.now,
): PlayApi {
  let access: { value: string; until: number } | null = null;

  async function send(url: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await fetcher(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch {
      throw new PlayApiError('RETRYABLE', 0);
    }
    if (res.ok) return res;
    if (res.status === 404 || res.status === 410) throw new PlayApiError('NOT_FOUND', res.status);
    throw new PlayApiError(res.status === 429 || res.status >= 500 ? 'RETRYABLE' : 'REJECTED', res.status);
  }

  async function bearer(): Promise<string> {
    if (access && access.until > now()) return access.value;
    const iat = Math.floor(now() / 1000);
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(account.clientEmail)
      .setAudience(TOKEN_URL)
      .setIssuedAt(iat)
      .setExpirationTime(iat + 3600)
      .sign(await importPKCS8(account.privateKeyPem, 'RS256'));
    const res = await send(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    });
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new PlayApiError('RETRYABLE', res.status);
    access = { value: j.access_token, until: now() + Math.max(0, (j.expires_in ?? 0) - 60) * 1000 };
    return access.value;
  }

  const call = async (path: string, init: RequestInit = {}) =>
    send(`${API}/${encodeURIComponent(packageName)}/purchases/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await bearer()}`, 'Content-Type': 'application/json' },
    });

  return {
    packageName,
    async getPurchase(token) {
      return (await call(`productsv2/tokens/${encodeURIComponent(token)}`)).json() as Promise<PlayPurchase>;
    },
    async acknowledge(productId, token) {
      await call(`products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, {
        method: 'POST',
        body: '{}',
      });
    },
    async listVoided(startMs, pageToken) {
      const q = new URLSearchParams({ startTime: String(startMs), maxResults: '100' });
      if (pageToken) q.set('token', pageToken);
      const j = (await (await call(`voidedpurchases?${q}`)).json()) as {
        voidedPurchases?: VoidedPurchase[];
        tokenPagination?: { nextPageToken?: string };
      };
      return { purchases: j.voidedPurchases ?? [], next: j.tokenPagination?.nextPageToken ?? null };
    },
  };
}
