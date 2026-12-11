/**
 * Checks, before a start, that R2 accepts the S3 key the container will use (CMS_R2_ACCESS_KEY_ID and
 * CMS_R2_SECRET_ACCESS_KEY). On a database Directus has already installed, the image's bootstrap reads the
 * extensions from R2 first and exits with code 1 if R2 refuses the key ("Failed to sync extensions",
 * SignatureDoesNotMatch; reproduced on the 12.7.0 image). The Worker's own R2 binding works whatever that key is, so
 * only a request signed with the same key shows it. The request is one ListObjectsV2 of at most one key under
 * extensions/, signed with AWS Signature Version 4 like the S3 client in Directus.
 */

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(data));
}
/** RFC 3986 encoding as S3 expects it (encodeURIComponent leaves !'()* alone). */
const uriEncode = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export interface SignInput {
  method: string;
  url: URL;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** yyyymmddThhmmssZ */
  amzDate: string;
  /** Extra headers to sign (lower-case names). */
  headers?: Record<string, string>;
  payloadHash?: string;
}

/** The Authorization header of an AWS Signature Version 4 request, and the headers that were signed. */
export async function signV4(i: SignInput): Promise<Record<string, string>> {
  const payloadHash = i.payloadHash ?? (await sha256(''));
  const headers: Record<string, string> = {
    host: i.url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': i.amzDate,
    ...i.headers,
  };
  const names = Object.keys(headers).sort();
  const query = [...i.url.searchParams.entries()]
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonical = [
    i.method,
    i.url.pathname
      .split('/')
      .map((p) => uriEncode(decodeURIComponent(p)))
      .join('/') || '/',
    query,
    names.map((n) => `${n}:${String(headers[n]).trim()}\n`).join(''),
    names.join(';'),
    payloadHash,
  ].join('\n');
  const day = i.amzDate.slice(0, 8);
  const scope = `${day}/${i.region}/${i.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', i.amzDate, scope, await sha256(canonical)].join('\n');
  let key = await hmac(enc.encode(`AWS4${i.secretAccessKey}`), day);
  for (const part of [i.region, i.service, 'aws4_request']) key = await hmac(key, part);
  const signature = hex(await hmac(key, toSign));
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

/** S3 error codes that mean the key, its secret or its bucket permission is wrong: starting Directus cannot help. */
const REJECTED = new Set([
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'AccessDenied',
  'NoSuchBucket',
  'Unauthorized',
  'InvalidToken',
]);

export type R2KeyCheck =
  | { verdict: 'accepted'; status: number; ms: number }
  | { verdict: 'rejected'; status: number; code: string; ms: number }
  | { verdict: 'inconclusive'; status: number | null; detail: string; ms: number };

export async function checkR2Key(
  opts: { accountId: string; bucket: string; accessKeyId: string; secretAccessKey: string },
  fetcher: typeof fetch,
  now: () => Date = () => new Date(),
  timeoutMs = 5_000,
): Promise<R2KeyCheck> {
  const begun = Date.now();
  const url = new URL(`https://${opts.accountId}.r2.cloudflarestorage.com/${opts.bucket}`);
  url.searchParams.set('list-type', '2');
  url.searchParams.set('max-keys', '1');
  url.searchParams.set('prefix', 'extensions/');
  const amzDate = now()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  try {
    const headers = await signV4({
      method: 'GET',
      url,
      region: 'auto',
      service: 's3',
      accessKeyId: opts.accessKeyId,
      secretAccessKey: opts.secretAccessKey,
      amzDate,
    });
    delete headers.host;
    const r = await fetcher(url.toString(), { headers, signal: AbortSignal.timeout(timeoutMs) });
    const body = await r.text();
    const ms = Date.now() - begun;
    if (r.ok) return { verdict: 'accepted', status: r.status, ms };
    const code = /<Code>([^<]{1,64})<\/Code>/.exec(body)?.[1] ?? '';
    if (REJECTED.has(code) || r.status === 401)
      return { verdict: 'rejected', status: r.status, code: code || 'HTTP 401', ms };
    return { verdict: 'inconclusive', status: r.status, detail: code || `HTTP ${r.status}`, ms };
  } catch (e) {
    return {
      verdict: 'inconclusive',
      status: null,
      detail: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 160) : 'error',
      ms: Date.now() - begun,
    };
  }
}
