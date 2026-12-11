import { describe, expect, it } from 'vitest';
import { checkDatabase, checkHttp, type Connect, type SocketLike } from '../src/diagnostics';

/** A socket that answers the Postgres SSLRequest with `answer`, or never opens / never answers. */
function fakeSocket(opts: { open?: boolean; answer?: number | null; sent?: Uint8Array[] }): SocketLike {
  const sent = opts.sent ?? [];
  let deliver: (b: Uint8Array) => void = () => undefined;
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      deliver = (b) => c.enqueue(b);
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      sent.push(chunk);
      if (opts.answer !== null && opts.answer !== undefined) deliver(new Uint8Array([opts.answer]));
    },
  });
  return {
    opened: opts.open === false ? new Promise(() => undefined) : Promise.resolve({}),
    readable,
    writable,
    close: async () => undefined,
  };
}

describe('database check from the Worker', () => {
  it('reports TCP and the TLS offer, and sends only the SSLRequest (no user, no password)', async () => {
    const sent: Uint8Array[] = [];
    const connect: Connect = () => fakeSocket({ answer: 0x53, sent });
    const line = await checkDatabase('aws-0-ap-northeast-1.pooler.supabase.com', 5432, connect, 200);
    expect(line).toMatchObject({ event: 'cms_preflight_database', tcp: 'ok', tls: 'offered' });
    expect(sent).toEqual([new Uint8Array([0, 0, 0, 8, 4, 210, 22, 47])]);
  });

  it('says when the server refuses TLS, when TCP never opens, and when DNS fails', async () => {
    expect(await checkDatabase('h', 5432, () => fakeSocket({ answer: 0x4e }), 200)).toMatchObject({
      tls: 'refused by the server',
    });
    expect(await checkDatabase('h', 5432, () => fakeSocket({ open: false }), 50)).toMatchObject({
      tcp: 'failed',
      error: 'Error: TCP connect: no answer within 50 ms',
    });
    expect(await checkDatabase('h', 5432, () => fakeSocket({ answer: null }), 50)).toMatchObject({
      tcp: 'ok',
      error: 'Error: SSLRequest: no answer within 50 ms',
    });
    const dns: Connect = () => {
      throw new Error('getaddrinfo ENOTFOUND h');
    };
    expect(await checkDatabase('h', 5432, dns, 50)).toMatchObject({
      tcp: 'failed',
      error: 'Error: getaddrinfo ENOTFOUND h',
    });
  });
});

describe('HTTPS reachability check', () => {
  it('counts any status as reachable and reports a network error', async () => {
    const ok = (async () => new Response(null, { status: 403 })) as unknown as typeof fetch;
    expect(await checkHttp('r2 endpoint', 'https://x.example/', ok)).toMatchObject({
      target: 'r2 endpoint',
      status: 403,
    });
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await checkHttp('licensing.directus.com', 'https://l.example/', down)).toMatchObject({
      error: 'TypeError: fetch failed',
    });
  });
});
