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

describe('R2 key check before a start', () => {
  it('lists one key under extensions/ in the CMS bucket, signed with the container key, never sending the secret', async () => {
    let seen: { url: string; headers: Record<string, string> } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string> };
      return new Response('<ListBucketResult/>', { status: 200 });
    }) as unknown as typeof fetch;
    expect(await checkR2Key(opts, f)).toMatchObject({ verdict: 'accepted', status: 200 });
    expect(seen!.url).toBe(
      `https://${'a'.repeat(32)}.r2.cloudflarestorage.com/quizman-cms-media?list-type=2&max-keys=1&prefix=extensions%2F`,
    );
    expect(seen!.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=r{32}\/\d{8}\/auto\/s3\/aws4_request, /);
    expect(JSON.stringify(seen)).not.toContain('x'.repeat(64));
  });

  it('calls a wrong key, secret or bucket permission rejected, with the S3 error code', async () => {
    for (const [status, code] of [
      [403, 'SignatureDoesNotMatch'],
      [403, 'InvalidAccessKeyId'],
      [403, 'AccessDenied'],
      [404, 'NoSuchBucket'],
    ] as const) {
      const r = await checkR2Key(opts, xmlError(status, code) as unknown as typeof fetch);
      expect(r).toMatchObject({ verdict: 'rejected', status, code });
    }
  });

  it('does not block a start on a network error or an unexpected answer', async () => {
    expect(await checkR2Key(opts, xmlError(500, 'InternalError') as unknown as typeof fetch)).toMatchObject({
      verdict: 'inconclusive',
      detail: 'InternalError',
    });
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await checkR2Key(opts, down)).toMatchObject({ verdict: 'inconclusive', detail: 'TypeError: fetch failed' });
  });
});
