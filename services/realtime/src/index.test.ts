/**
 * Edge entry (B10): what the Worker does with a WebSocket upgrade before any Durable Object sees it.
 * The DOs are stubbed: these tests only check which requests are let through, and with which headers.
 */
import { DEFAULT_CONFIG, issueWsTicket, signRequest, signToken } from '@ka/shared';
import { describe, expect, it } from 'vitest';
import type { RealtimeEnv } from './api-client';
import worker from './index';

const SECRET = 'edge-test-ticket-secret';
const SERVICE = 'edge-test-service-secret';
const ROOM = '11111111-1111-4111-8111-111111111111';
const OTHER_ROOM = '55555555-5555-4555-8555-555555555555';
const identity = {
  sub: '22222222-2222-4222-8222-222222222222',
  sid: 'edge-session',
  lid: '33333333-3333-4333-8333-333333333333',
  kind: 'ROOM',
  ref: ROOM,
  answerMode: 'MULTIPLE_CHOICE',
  nickname: '測試玩家',
} as const;

function harness() {
  const seen: { ns: string; name: string; url: string; headers: Headers; body: string }[] = [];
  const ns = (label: string) =>
    ({
      idFromName: (name: string) => ({ label, name }),
      get: (id: { label: string; name: string }) => ({
        fetch: async (req: Request) => {
          seen.push({ ns: id.label, name: id.name, url: req.url, headers: req.headers, body: await req.text() });
          return new Response('ok');
        },
      }),
    }) as unknown as DurableObjectNamespace;
  const env: RealtimeEnv = {
    API: undefined,
    SERVICE_SIGNING_SECRET: SERVICE,
    TICKET_SECRET: SECRET,
    ROOMS: ns('ROOMS'),
    MATCHMAKER: ns('MATCHMAKER'),
  };
  return { env, seen };
}

const upgrade = (path: string, protocol?: string) =>
  new Request(`https://rt.example${path}`, {
    headers: { Upgrade: 'websocket', ...(protocol ? { 'Sec-WebSocket-Protocol': protocol } : {}) },
  });

describe('realtime edge: WebSocket upgrades', () => {
  it('lets a fresh room ticket through to its own room only, passing claims but never the ticket', async () => {
    const { env, seen } = harness();
    const { ticket, jti } = await issueWsTicket(SECRET, identity, Date.now());
    const res = await worker.fetch(upgrade(`/rooms/${ROOM}/ws`, `ka.v1, t.${ticket}`), env);
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.ns).toBe('ROOMS');
    expect(seen[0]!.name).toBe(ROOM);
    const h = seen[0]!.headers;
    expect(h.get('X-KA-User')).toBe(identity.sub);
    expect(h.get('X-KA-Jti')).toBe(jti);
    expect(h.get('X-KA-Lid')).toBe(identity.lid);
    expect(h.get('Sec-WebSocket-Protocol')).toBe('ka.v1');
    for (const [, value] of h) expect(value).not.toContain(ticket);
  });

  it('forwards public cosmetics from the claims, and nothing when the ticket has none', async () => {
    const { env, seen } = harness();
    const looks = { frame: 'frame-geo-neon-corgi', title: 'title-quiz-buddy' };
    const dressed = await issueWsTicket(SECRET, { ...identity, looks }, Date.now());
    await worker.fetch(upgrade(`/rooms/${ROOM}/ws`, `ka.v1, t.${dressed.ticket}`), env);
    expect(JSON.parse(decodeURIComponent(seen[0]!.headers.get('X-KA-Looks')!))).toEqual(looks);
    const plain = await issueWsTicket(SECRET, identity, Date.now());
    await worker.fetch(upgrade(`/rooms/${ROOM}/ws`, `ka.v1, t.${plain.ticket}`), env);
    expect(seen[1]!.headers.get('X-KA-Looks')).toBeNull();
  });

  it('refuses a room ticket used on another room (403) and never reaches either room', async () => {
    const { env, seen } = harness();
    const { ticket } = await issueWsTicket(SECRET, identity, Date.now());
    const res = await worker.fetch(upgrade(`/rooms/${OTHER_ROOM}/ws`, `ka.v1, t.${ticket}`), env);
    expect(res.status).toBe(403);
    expect(await res.text()).toBe('ticket rejected: WRONG_TARGET');
    expect(seen).toHaveLength(0);
  });

  it('refuses a room ticket on the ranked queue socket', async () => {
    const { env, seen } = harness();
    const { ticket } = await issueWsTicket(SECRET, identity, Date.now());
    const res = await worker.fetch(upgrade('/matchmaking/MULTIPLE_CHOICE/ws', `ka.v1, t.${ticket}`), env);
    expect(res.status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it('refuses an expired ticket, a forged signature and a ticket signed with another secret (401)', async () => {
    const { env, seen } = harness();
    const old = await issueWsTicket(SECRET, identity, Date.now() - 120_000);
    const fresh = await issueWsTicket(SECRET, identity, Date.now());
    const [body, sig] = fresh.ticket.split('.');
    const forged = `${body}.${sig!.slice(0, -2)}${sig!.endsWith('00') ? '11' : '00'}`;
    const otherKey = await issueWsTicket('someone-elses-secret', identity, Date.now());
    for (const t of [old.ticket, forged, otherKey.ticket]) {
      const res = await worker.fetch(upgrade(`/rooms/${ROOM}/ws`, `ka.v1, t.${t}`), env);
      expect(res.status).toBe(401);
    }
    expect(seen).toHaveLength(0);
  });

  it('refuses a correctly signed claim set that lives longer than 30 s', async () => {
    const { env, seen } = harness();
    const now = Date.now();
    const long = await signToken(SECRET, {
      ...identity,
      v: 2,
      jti: '1234567890abcdef1234567890abcdef',
      iat: now,
      exp: now + 10 * 60_000,
    });
    const res = await worker.fetch(upgrade(`/rooms/${ROOM}/ws`, `ka.v1, t.${long}`), env);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('ticket rejected: TTL_TOO_LONG');
    expect(seen).toHaveLength(0);
  });

  it('ignores a ticket placed in the URL query, and needs an Upgrade header', async () => {
    const { env, seen } = harness();
    const { ticket } = await issueWsTicket(SECRET, identity, Date.now());
    const inQuery = await worker.fetch(upgrade(`/rooms/${ROOM}/ws?t=${ticket}`), env);
    expect(inQuery.status).toBe(401);
    const noUpgrade = await worker.fetch(
      new Request(`https://rt.example/rooms/${ROOM}/ws`, { headers: { 'Sec-WebSocket-Protocol': `t.${ticket}` } }),
      env,
    );
    expect(noUpgrade.status).toBe(426);
    expect(seen).toHaveLength(0);
  });
});

describe('realtime deletion delivery edge', () => {
  const path = '/internal/account-deletions';
  const fakeNotice = { userId: identity.sub, lockId: identity.lid, kind: 'ROOM', ref: ROOM };
  const invoke = async (notice: unknown, secret = SERVICE) => {
    const ctx = harness();
    const body = JSON.stringify(notice);
    const ts = Date.now();
    const sig = await signRequest(secret, 'POST', path, body, ts);
    const res = await worker.fetch(
      new Request('https://rt.example' + path, {
        method: 'POST',
        body,
        headers: { 'X-KA-Timestamp': String(ts), 'X-KA-Signature': sig },
      }),
      ctx.env,
    );
    return { status: res.status, seen: ctx.seen };
  };
  it.each([
    [fakeNotice, 'ROOMS', ROOM],
    [{ ...fakeNotice, kind: 'QUEUE', ref: 'TEXT_ENTRY' }, 'MATCHMAKER', 'TEXT_ENTRY'],
  ])('allows only the exact signed target to reach its namespace', async (notice, ns, name) => {
    const result = await invoke(notice);
    expect(result.status).toBe(200);
    expect(result.seen).toHaveLength(1);
    expect(result.seen[0]).toMatchObject({ ns, name, body: JSON.stringify(notice) });
  });
  it('refuses a wrong signer, malformed target and credential-bearing additions without routing', async () => {
    expect(await invoke(fakeNotice, 'different-secret')).toEqual({ status: 401, seen: [] });
    expect(await invoke({ ...fakeNotice, kind: 'QUEUE' })).toEqual({ status: 400, seen: [] });
    expect(await invoke({ ...fakeNotice, sessionId: 'unexpected' })).toEqual({ status: 400, seen: [] });
  });
});

describe('realtime edge: internal room calls', () => {
  const path = `/internal/rooms/${ROOM}/leave`;
  const body = JSON.stringify({ userId: identity.sub, lockId: identity.lid, extra: 'dropped' });

  it('accepts a call signed by the API and forwards only userId and lockId', async () => {
    const { env, seen } = harness();
    const ts = Date.now();
    const sig = await signRequest(SERVICE, 'POST', path, body, ts);
    const res = await worker.fetch(
      new Request(`https://rt.example${path}`, {
        method: 'POST',
        body,
        headers: { 'X-KA-Timestamp': String(ts), 'X-KA-Signature': sig },
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(JSON.parse(seen[0]!.body)).toEqual({ userId: identity.sub, lockId: identity.lid });
  });

  it('refuses an unsigned call, a stale signature and a signature for another room', async () => {
    const { env, seen } = harness();
    const ts = Date.now();
    const stale = Date.now() - 10 * 60_000;
    const cases: { ts: number; sig: string }[] = [
      { ts, sig: '' },
      { ts: stale, sig: await signRequest(SERVICE, 'POST', path, body, stale) },
      { ts, sig: await signRequest(SERVICE, 'POST', `/internal/rooms/${OTHER_ROOM}/leave`, body, ts) },
      { ts, sig: await signRequest(SERVICE, 'POST', path, body.replace('dropped', 'changed'), ts) },
    ];
    for (const c of cases) {
      const res = await worker.fetch(
        new Request(`https://rt.example${path}`, {
          method: 'POST',
          body,
          headers: { 'X-KA-Timestamp': String(c.ts), 'X-KA-Signature': c.sig },
        }),
        env,
      );
      expect(res.status).toBe(401);
    }
    expect(seen).toHaveLength(0);
  });
});

describe('realtime edge: link check', () => {
  const ping = async (token: string, api: (path: string) => number, secret = SERVICE) => {
    const { env, seen } = harness();
    env.API = {
      fetch: async (req) => {
        const status = api(new URL(req.url).pathname);
        return Response.json(
          status === 200
            ? { data: { releaseId: 'r1', config: DEFAULT_CONFIG }, error: null }
            : { data: null, error: { code: 'X' } },
          { status },
        );
      },
    };
    const body = JSON.stringify({ token });
    const ts = Date.now();
    const res = await worker.fetch(
      new Request('https://rt.example/internal/ping', {
        method: 'POST',
        body,
        headers: {
          'X-KA-Timestamp': String(ts),
          'X-KA-Signature': await signRequest(secret, 'POST', '/internal/ping', body, ts),
        },
      }),
      env,
    );
    expect(seen).toHaveLength(0);
    return res;
  };
  const good = () => signToken(SECRET, { exp: Date.now() + 60_000 });

  it('is refused without the service secret', async () => {
    expect((await ping(await good(), () => 200, 'other')).status).toBe(401);
  });

  it('tells a ticket secret mismatch and a failing release config apart', async () => {
    expect(await (await ping(await good(), () => 200)).json()).toEqual({ ticket: true, api: true });
    const other = await signToken('other', { exp: Date.now() + 60_000 });
    expect(await (await ping(other, () => 200)).json()).toEqual({ ticket: false, api: true });
    const broken = await ping(await good(), (path) => (path.startsWith('/internal/configs/') ? 500 : 200));
    expect(await broken.json()).toEqual({ ticket: true, api: false });
  });
});
