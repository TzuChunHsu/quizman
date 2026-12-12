import { describe, expect, it } from 'vitest';
import { checkR2Key, signV4 } from '../src/r2-check';

// The worked examples in the Amazon S3 documentation ("Signature Calculations for the Authorization Header").
const AWS = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('AWS Signature Version 4', () => {
  it('matches the S3 documentation example for GET Object', async () => {
    const h = await signV4({
      ...AWS,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      region: 'us-east-1',
      service: 's3',
      amzDate: '20130524T000000Z',
      headers: { range: 'bytes=0-9' },
      payloadHash: EMPTY,
    });
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('matches the S3 documentation example for GET Bucket (list objects)', async () => {
    const h = await signV4({
      ...AWS,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'),
      region: 'us-east-1',
      service: 's3',
      amzDate: '20130524T000000Z',
      payloadHash: EMPTY,
    });
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
    );
  });
});

const xmlError = (status: number, code: string) => async () =>
  new Response(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>m</Message></Error>`, { status });
const opts = {
  accountId: 'a'.repeat(32),
  bucket: 'quizman-cms-media',
  accessKeyId: 'r'.repeat(32),
  secretAccessKey: 'x'.repeat(64),
};

/** An S3 bucket in memory that answers like R2, and can refuse one operation. */
function fakeR2(refuse?: { method: string; status: number; code: string }, mangleGet = false) {
  const objects = new Map<string, string>();
  const calls: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? init.body : undefined;
    calls.push({ method, url, headers: init.headers as Record<string, string>, body });
    if (refuse && refuse.method === method)
      return new Response(`<Error><Code>${refuse.code}</Code><Message>m</Message></Error>`, { status: refuse.status });
    const key = new URL(url).pathname.split('/').slice(2).join('/');
    if (method === 'PUT') objects.set(key, body ?? '');
    if (method === 'DELETE') objects.delete(key);
    if (method === 'GET' && key) return new Response(mangleGet ? 'other' : (objects.get(key) ?? ''), { status: 200 });
    return new Response(method === 'GET' ? '<ListBucketResult/>' : '', { status: 200 });
  }) as unknown as typeof fetch;
  return { f, objects, calls };
}

describe('R2 key check at each start', () => {
  it('lists, writes, reads back and deletes with the container key, leaves nothing behind and never sends the secret', async () => {
    const r2 = fakeR2();
    const r = await checkR2Key(opts, r2.f);
    expect(r.verdict).toBe('accepted');
    expect(r.ops.map((o) => [o.op, o.ok])).toEqual([
      ['list', true],
      ['put', true],
      ['get', true],
      ['delete', true],
    ]);
    expect(r2.calls[0]!.url).toBe(
      `https://${'a'.repeat(32)}.r2.cloudflarestorage.com/quizman-cms-media?list-type=2&max-keys=1&prefix=extensions%2F`,
    );
    expect(r2.calls[1]!.url).toMatch(/\/quizman-cms-media\/\.quizman-preflight\/\d+-[0-9a-f-]{36}\.txt$/);
    expect(r2.calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET', 'DELETE']);
    expect(r2.objects.size).toBe(0);
    for (const c of r2.calls)
      expect(c.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=r{32}\/\d{8}\/auto\/s3\/aws4_request, /);
    expect(JSON.stringify(r2.calls)).not.toContain('x'.repeat(64));
  });

  it('calls a wrong key, secret or bucket permission rejected, with the operation and the S3 error code', async () => {
    for (const [status, code] of [
      [403, 'SignatureDoesNotMatch'],
      [403, 'InvalidAccessKeyId'],
      [403, 'AccessDenied'],
      [404, 'NoSuchBucket'],
    ] as const) {
      const r = await checkR2Key(opts, fakeR2({ method: 'GET', status, code }).f);
      expect(r).toMatchObject({ verdict: 'rejected', op: 'list', status, code });
    }
    // a read-only token: listing works, writing is refused, and nothing is left to delete
    const ro = fakeR2({ method: 'PUT', status: 403, code: 'AccessDenied' });
    expect(await checkR2Key(opts, ro.f)).toMatchObject({ verdict: 'rejected', op: 'put', code: 'AccessDenied' });
    expect(ro.calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
  });

  it('does not call a key accepted when it is not known to work', async () => {
    expect(await checkR2Key(opts, xmlError(500, 'InternalError') as unknown as typeof fetch)).toMatchObject({
      verdict: 'inconclusive',
      op: 'list',
      detail: 'InternalError',
    });
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await checkR2Key(opts, down)).toMatchObject({ verdict: 'inconclusive', detail: 'TypeError: fetch failed' });
    // a read that returns other bytes is not a pass, and the object is still deleted
    const odd = fakeR2(undefined, true);
    expect(await checkR2Key(opts, odd.f)).toMatchObject({ verdict: 'inconclusive', op: 'get', detail: 'body differs' });
    expect(odd.objects.size).toBe(0);
  });
});
