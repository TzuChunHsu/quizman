/**
 * Checks, at each start, what R2 lets the container's own S3 key do (CMS_R2_ACCESS_KEY_ID and
 * CMS_R2_SECRET_ACCESS_KEY): list the extensions, then put, read back and delete one throwaway object under
 * .quizman-preflight/. The Worker's R2 binding is a separate permission and works whatever that key is, so only
 * requests signed with the same key show it. Directus needs all four: it lists and reads extensions/ before it listens
 * (on an installed database a refusal ends the container with code 1, reproduced on the 12.7.0 image) and writes and
 * deletes uploads. Requests are signed with AWS Signature Version 4 like the S3 client in Directus.
 *
 * The answer keeps three verdicts apart: accepted (all four succeeded), rejected (R2 refused one with an error that
 * means the key, secret or bucket permission is wrong) and inconclusive (anything else: the key is not known to work).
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

/** S3 error codes that mean the key, its secret or its bucket permission is wrong. */
const REJECTED = new Set([
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'AccessDenied',
  'NoSuchBucket',
  'Unauthorized',
  'InvalidToken',
]);

export type R2Op = 'list' | 'put' | 'get' | 'delete';

export interface R2OpResult {
  op: R2Op;
  ok: boolean;
  status: number | null;
  /** The S3 error code, "HTTP n", "body differs" or the network error, when not ok. */
  code?: string;
  ms: number;
}

export type R2KeyCheck =
  | { verdict: 'accepted'; ops: R2OpResult[]; ms: number }
  | { verdict: 'rejected'; op: R2Op; status: number; code: string; ops: R2OpResult[]; ms: number }
  | { verdict: 'inconclusive'; op: R2Op; status: number | null; detail: string; ops: R2OpResult[]; ms: number };

export const PREFLIGHT_PREFIX = '.quizman-preflight/';

export async function checkR2Key(
  opts: { accountId: string; bucket: string; accessKeyId: string; secretAccessKey: string },
  fetcher: typeof fetch,
  now: () => Date = () => new Date(),
  timeoutMs = 5_000,
): Promise<R2KeyCheck> {
  const begun = Date.now();
  const base = `https://${opts.accountId}.r2.cloudflarestorage.com/${opts.bucket}`;
  const objectKey = `${PREFLIGHT_PREFIX}${now().getTime()}-${crypto.randomUUID()}.txt`;
  const content = `quizman cms preflight ${objectKey}`;
  const ops: R2OpResult[] = [];

  const call = async (op: R2Op, method: string, url: URL, payload = ''): Promise<string | null> => {
    const t = Date.now();
    const amzDate = now()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
    try {
      const headers = await signV4({
        method,
        url,
        region: 'auto',
        service: 's3',
        accessKeyId: opts.accessKeyId,
        secretAccessKey: opts.secretAccessKey,
        amzDate,
        payloadHash: await sha256(payload),
        headers: payload ? { 'content-type': 'text/plain' } : undefined,
      });
      delete headers.host;
      const r = await fetcher(url.toString(), {
        method,
        headers,
        body: payload || undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await r.text();
      if (r.ok) {
        ops.push({ op, ok: true, status: r.status, ms: Date.now() - t });
        return text;
      }
      const code = /<Code>([^<]{1,64})<\/Code>/.exec(text)?.[1] || `HTTP ${r.status}`;
      ops.push({ op, ok: false, status: r.status, code, ms: Date.now() - t });
      return null;
    } catch (e) {
      const code = e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 160) : 'error';
      ops.push({ op, ok: false, status: null, code, ms: Date.now() - t });
      return null;
    }
  };

  const list = new URL(base);
  list.searchParams.set('list-type', '2');
  list.searchParams.set('max-keys', '1');
  list.searchParams.set('prefix', 'extensions/');
  const object = new URL(`${base}/${objectKey}`);
  let wrote = false;
  if ((await call('list', 'GET', list)) !== null && (await call('put', 'PUT', object, content)) !== null) {
    wrote = true;
    const read = await call('get', 'GET', object);
    if (read !== null && read !== content) {
      const last = ops[ops.length - 1];
      if (last) Object.assign(last, { ok: false, code: 'body differs' });
    }
  }
  // the throwaway object never stays, even when the read failed
  if (wrote) await call('delete', 'DELETE', object);

  const ms = Date.now() - begun;
  const bad = ops.find((o) => !o.ok);
  if (!bad) return { verdict: 'accepted', ops, ms };
  if (bad.status !== null && (REJECTED.has(bad.code ?? '') || bad.status === 401))
    return { verdict: 'rejected', op: bad.op, status: bad.status, code: bad.code ?? `HTTP ${bad.status}`, ops, ms };
  return { verdict: 'inconclusive', op: bad.op, status: bad.status, detail: bad.code ?? 'error', ops, ms };
}
