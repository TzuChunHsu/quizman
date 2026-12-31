/**
 * Realtime Worker entry (plan §06). Public: WebSocket upgrades authenticated by short-lived, single-use, scoped
 * tickets issued by the API or the matchmaker (never the Supabase JWT, never anything the client claims about itself).
 * Internal (HMAC-signed by the API): room init, membership check, settings, leave.
 *
 * Tickets are read only from Sec-WebSocket-Protocol ("ka.v1, t.<ticket>"): a URL query would end up in access
 * logs. Nothing here logs a ticket; the target DO consumes its jti exactly once.
 */
import {
  checkTicketClaims,
  REALTIME_DELETION_PATH,
  RealtimeDeletionNoticeZ,
  verifySignedRequest,
  verifyToken,
  type TicketTarget,
} from '@ka/shared';
import { activeConfig, apiCall, type RealtimeEnv } from './api-client';

export { RoomDO } from './room-do';
export { MatchmakerDO } from './matchmaker-do';

const ticketFrom = (req: Request): string | null => {
  const proto = req.headers.get('Sec-WebSocket-Protocol') ?? '';
  const t = proto
    .split(',')
    .map((p) => p.trim())
    .find((p) => p.startsWith('t.'));
  return t ? t.slice(2) : null;
};

const INTERNAL = /^\/internal\/rooms\/([0-9a-f-]{36})\/(init|member|leave|settings)$/;

export default {
  async fetch(req: Request, env: RealtimeEnv): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') {
      const commit = env.BUILD_COMMIT && /^[0-9a-f]{40}$/.test(env.BUILD_COMMIT) ? env.BUILD_COMMIT : undefined;
      return Response.json({ status: 'ok', ...(commit ? { commit } : {}) });
    }

    const roomWs = /^\/rooms\/([0-9a-f-]{36})\/ws$/.exec(url.pathname);
    const queueWs = /^\/matchmaking\/(MULTIPLE_CHOICE|TEXT_ENTRY)\/ws$/.exec(url.pathname);
    if (roomWs || queueWs) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const raw = ticketFrom(req);
      const now = Date.now();
      const signed = raw ? await verifyToken<{ exp: number }>(env.TICKET_SECRET, raw, now).catch(() => null) : null;
      if (!signed) return new Response('invalid ticket', { status: 401 });
      const target: TicketTarget = roomWs
        ? { kind: 'ROOM', roomId: roomWs[1]! }
        : { kind: 'QUEUE', answerMode: queueWs![1] as 'MULTIPLE_CHOICE' | 'TEXT_ENTRY' };
      const check = checkTicketClaims(signed, target, now);
      if (!check.ok)
        return new Response(`ticket rejected: ${check.reason}`, {
          status: check.reason === 'WRONG_TARGET' ? 403 : 401,
        });
      const t = check.claims;
      // only the claims travel on; the raw ticket (and the client's protocol header) stop here
      const headers = new Headers();
      headers.set('Upgrade', 'websocket');
      if ((req.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').some((value) => value.trim() === 'ka.v1'))
        headers.set('Sec-WebSocket-Protocol', 'ka.v1');
      headers.set('X-KA-User', t.sub);
      headers.set('X-KA-Nickname', encodeURIComponent(JSON.stringify(t.nickname)));
      if (t.looks) headers.set('X-KA-Looks', encodeURIComponent(JSON.stringify(t.looks)));
      headers.set('X-KA-Jti', t.jti);
      headers.set('X-KA-Iat', String(t.iat));
      headers.set('X-KA-Exp', String(t.exp));
      headers.set('X-KA-Sid', t.sid);
      headers.set('X-KA-Lid', t.lid);
      if (roomWs) {
        const stub = env.ROOMS.get(env.ROOMS.idFromName(roomWs[1]!));
        return stub.fetch(new Request('https://room/ws', { headers }));
      }
      if (url.searchParams.get('rivals') === 'ranked') headers.set('X-KA-Rivals', 'ranked');
      headers.set('X-KA-Mode', t.answerMode);
      headers.set('X-KA-Rating', String(t.rating));
      headers.set('X-KA-Season', String(t.seasonId));
      headers.set('X-KA-Release', String(t.releaseId));
      const stub = env.MATCHMAKER.get(env.MATCHMAKER.idFromName(t.answerMode));
      return stub.fetch(new Request('https://mm/ws', { headers }));
    }

    const internal = INTERNAL.exec(url.pathname);
    const deletion = url.pathname === REALTIME_DELETION_PATH;
    const ping = url.pathname === '/internal/ping';
    if ((internal || deletion || ping) && req.method === 'POST') {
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
      if (ping) {
        const { token } = JSON.parse(body) as { token?: string };
        const ticket = await verifyToken(env.TICKET_SECRET, String(token), Date.now()).then(Boolean, () => false);
        const api = await activeConfig(env)
          .then((a) => apiCall(env, 'GET', `/internal/configs/${encodeURIComponent(a.releaseId)}`))
          .then(
            () => true,
            () => false,
          );
        return Response.json({ ticket, api });
      }
      if (deletion) {
        let decoded: unknown;
        try {
          decoded = JSON.parse(body);
        } catch {
          /* handled by the schema below */
        }
        const checked = RealtimeDeletionNoticeZ.safeParse(decoded);
        if (!checked.success) return new Response('invalid deletion notice', { status: 400 });
        const notice = checked.data;
        const ns = notice.kind === 'ROOM' ? env.ROOMS : env.MATCHMAKER;
        return ns.get(ns.idFromName(notice.ref)).fetch(
          new Request('https://do/account-revoked', {
            method: 'POST',
            body: JSON.stringify(notice),
          }),
        );
      }
      if (!internal) return new Response('not found', { status: 404 });
      const stub = env.ROOMS.get(env.ROOMS.idFromName(internal[1]!));
      const action = internal[2]!;
      if (action === 'init') {
        const input = JSON.parse(body) as Record<string, unknown>;
        return stub.fetch(
          new Request('https://room/init', { method: 'POST', body: JSON.stringify({ ...input, kind: 'ROOM' }) }),
        );
      }
      if (action === 'settings') return stub.fetch(new Request('https://room/settings', { method: 'POST', body }));
      const { userId, lockId } = JSON.parse(body) as { userId: string; lockId?: string };
      return stub.fetch(
        new Request(`https://room/${action}`, { method: 'POST', body: JSON.stringify({ userId, lockId }) }),
      );
    }
    return new Response('not found', { status: 404 });
  },
};
