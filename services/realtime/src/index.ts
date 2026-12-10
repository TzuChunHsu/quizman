/**
 * Realtime Worker entry (plan §06). Public: WebSocket upgrades authenticated by short-lived scoped tickets issued by
 * the API (never the Supabase JWT, never anything the client claims about itself). Internal: room init, signed by the API.
 */
import { verifySignedRequest, verifyToken } from '@ka/shared';
import type { RealtimeEnv } from './api-client';

export { RoomDO } from './room-do';
export { MatchmakerDO } from './matchmaker-do';

interface Ticket {
  sub: string;
  kind: 'ROOM' | 'QUEUE';
  ref: string;
  answerMode: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  rating?: number;
  seasonId?: string | null;
  nickname: string;
  exp: number;
}

const ticketFrom = (req: Request, url: URL) => {
  // preferred: Sec-WebSocket-Protocol "ka.v1, t.<ticket>" (keeps it out of URLs/logs); fallback ?ticket=
  const proto = req.headers.get('Sec-WebSocket-Protocol') ?? '';
  const t = proto
    .split(',')
    .map((p) => p.trim())
    .find((p) => p.startsWith('t.'));
  return t ? t.slice(2) : url.searchParams.get('ticket');
};

export default {
  async fetch(req: Request, env: RealtimeEnv): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') return Response.json({ status: 'ok' });

    const roomWs = /^\/rooms\/([0-9a-f-]{36})\/ws$/.exec(url.pathname);
    const queueWs = /^\/matchmaking\/(MULTIPLE_CHOICE|TEXT_ENTRY)\/ws$/.exec(url.pathname);
    if (roomWs || queueWs) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const raw = ticketFrom(req, url);
      const t = raw ? await verifyToken<Ticket>(env.TICKET_SECRET, raw, Date.now()) : null;
      if (!t) return new Response('invalid ticket', { status: 401 });
      const headers = new Headers(req.headers);
      headers.set('X-KA-User', t.sub);
      headers.set('X-KA-Nickname', t.nickname);
      if (roomWs) {
        if (t.kind !== 'ROOM' || t.ref !== roomWs[1])
          return new Response('ticket not valid for this room', { status: 403 });
        const stub = env.ROOMS.get(env.ROOMS.idFromName(roomWs[1]!));
        return stub.fetch(new Request('https://room/ws', { headers }));
      }
      if (t.kind !== 'QUEUE' || t.answerMode !== queueWs![1] || typeof t.rating !== 'number' || !t.seasonId)
        return new Response('ticket not valid for this queue', { status: 403 });
      headers.set('X-KA-Mode', t.answerMode);
      headers.set('X-KA-Rating', String(t.rating));
      headers.set('X-KA-Season', t.seasonId);
      const stub = env.MATCHMAKER.get(env.MATCHMAKER.idFromName(t.answerMode));
      return stub.fetch(new Request('https://mm/ws', { headers }));
    }

    const member = /^\/internal\/rooms\/([0-9a-f-]{36})\/member$/.exec(url.pathname);
    if (member && req.method === 'POST') {
      const body = await req.text();
      const ok = await verifySignedRequest(
        env.SERVICE_SIGNING_SECRET,
        'POST',
        url.pathname,
        body,
        Number(req.headers.get('X-KA-Timestamp')),
        req.headers.get('X-KA-Signature') ?? '',
        Date.now(),
      );
      if (!ok) return new Response('invalid signature', { status: 401 });
      const { userId } = JSON.parse(body) as { userId: string };
      const stub = env.ROOMS.get(env.ROOMS.idFromName(member[1]!));
      return stub.fetch(new Request('https://room/member', { method: 'POST', body: JSON.stringify({ userId }) }));
    }

    const init = /^\/internal\/rooms\/([0-9a-f-]{36})\/init$/.exec(url.pathname);
    if (init && req.method === 'POST') {
      const body = await req.text();
      const ok = await verifySignedRequest(
        env.SERVICE_SIGNING_SECRET,
        'POST',
        url.pathname,
        body,
        Number(req.headers.get('X-KA-Timestamp')),
        req.headers.get('X-KA-Signature') ?? '',
        Date.now(),
      );
      if (!ok) return new Response('invalid signature', { status: 401 });
      const input = JSON.parse(body) as Record<string, unknown>;
      const stub = env.ROOMS.get(env.ROOMS.idFromName(init[1]!));
      return stub.fetch(
        new Request('https://room/init', { method: 'POST', body: JSON.stringify({ ...input, kind: 'ROOM' }) }),
      );
    }
    return new Response('not found', { status: 404 });
  },
};
