import { describe, expect, it } from 'vitest';
import { verifyToken } from './crypto';
import { checkTicketClaims, cleanLooks, issueWsTicket, type TicketTarget, type WsTicketClaims } from './tickets';

const now = 1_800_000_000_000;
const roomId = '11111111-1111-4111-8111-111111111111';
const room: TicketTarget = { kind: 'ROOM', roomId };
const queue: TicketTarget = { kind: 'QUEUE', answerMode: 'MULTIPLE_CHOICE' };
const roomIdentity = {
  sub: '22222222-2222-4222-8222-222222222222',
  sid: 'example-session',
  lid: '33333333-3333-4333-8333-333333333333',
  kind: 'ROOM',
  ref: roomId,
  answerMode: 'MULTIPLE_CHOICE',
  nickname: '測試玩家',
} as const;
const roomClaims = {
  ...roomIdentity,
  v: 2,
  jti: '1234567890abcdef1234567890abcdef',
  iat: now,
  exp: now + 30_000,
} as const;
const queueClaims = {
  ...roomClaims,
  kind: 'QUEUE',
  ref: 'ranked:MULTIPLE_CHOICE',
  rating: 1000,
  seasonId: '44444444-4444-4444-8444-444444444444',
  releaseId: 'release-2',
} as const;

describe('WebSocket ticket claims', () => {
  it('issues a signed, target-bound version 2 ticket valid for 30 seconds', async () => {
    const secret = 'unit-test-only';
    const issued = await issueWsTicket(secret, roomIdentity, now);
    const token = await verifyToken<WsTicketClaims>(secret, issued.ticket, now);
    expect(token).toEqual({ ...roomClaims, jti: issued.jti });
    expect(checkTicketClaims(token, room, now)).toEqual({ ok: true, claims: token });
    expect(issued.expiresAt).toBe(now + 30_000);
    const next = await issueWsTicket(secret, roomIdentity, now);
    expect(next.jti).not.toBe(issued.jti);
  });

  it.each([
    [{ iat: now, exp: now }, 'MALFORMED'],
    [{ iat: now + 2, exp: now + 1 }, 'MALFORMED'],
    [{ iat: now + 0.5 }, 'MALFORMED'],
    [{ exp: Number.NaN }, 'MALFORMED'],
    [{ exp: now + 30_001 }, 'TTL_TOO_LONG'],
    [{ iat: now + 5_001 }, 'NOT_YET_VALID'],
    [{ iat: now - 2, exp: now - 1 }, 'EXPIRED'],
  ])('rejects invalid or out-of-policy timestamps %o', (timestamps, reason) => {
    expect(checkTicketClaims({ ...roomClaims, ...timestamps }, room, now)).toEqual({ ok: false, reason });
  });

  it('accepts the expiry tick and the full issued-at skew tolerance', () => {
    expect(checkTicketClaims(roomClaims, room, now + 30_000).ok).toBe(true);
    expect(checkTicketClaims({ ...roomClaims, iat: now + 5_000 }, room, now).ok).toBe(true);
  });

  it('requires the claimed room or ranked answer mode to match the socket target', () => {
    expect(checkTicketClaims(roomClaims, { kind: 'ROOM', roomId: roomClaims.lid }, now)).toEqual({
      ok: false,
      reason: 'WRONG_TARGET',
    });
    expect(checkTicketClaims(roomClaims, queue, now)).toEqual({ ok: false, reason: 'WRONG_TARGET' });
    expect(checkTicketClaims(queueClaims, { kind: 'QUEUE', answerMode: 'TEXT_ENTRY' }, now)).toEqual({
      ok: false,
      reason: 'WRONG_TARGET',
    });
    expect(checkTicketClaims(queueClaims, queue, now)).toEqual({ ok: true, claims: queueClaims });
  });

  it.each([{ releaseId: undefined }, { releaseId: 'r'.repeat(65) }, { seasonId: true }, { rating: 1000.5 }])(
    'requires well-formed ranked queue claims %o',
    (fields) => {
      expect(checkTicketClaims({ ...queueClaims, ...fields }, queue, now)).toEqual({ ok: false, reason: 'MALFORMED' });
    },
  );
});

describe('public cosmetics on tickets (opponent cosmetic sync)', () => {
  it('keeps known slots with well-formed item ids', () => {
    const looks = { avatar: 'avatar-corgi', frame: 'frame-geo-neon-corgi', emote_pack: 'emote_pack_1' };
    const r = checkTicketClaims({ ...roomClaims, looks }, room, now);
    expect(r).toEqual({ ok: true, claims: { ...roomClaims, looks } });
  });

  it('drops unknown slots and bad ids instead of refusing the ticket', () => {
    const r = checkTicketClaims(
      { ...roomClaims, looks: { frame: 'frame-a', hat: 'hat-1', title: 'Bad Id', nameplate: 'x'.repeat(65) } },
      room,
      now,
    );
    expect(r).toEqual({ ok: true, claims: { ...roomClaims, looks: { frame: 'frame-a' } } });
    expect(checkTicketClaims({ ...roomClaims, looks: ['frame-a'] }, room, now)).toEqual({
      ok: true,
      claims: roomClaims,
    });
    expect(checkTicketClaims({ ...roomClaims, looks: { hat: 'x' } }, room, now)).toEqual({
      ok: true,
      claims: roomClaims,
    });
  });

  it('cleanLooks returns undefined when nothing is left', () => {
    expect(cleanLooks(undefined)).toBeUndefined();
    expect(cleanLooks('frame-a')).toBeUndefined();
    expect(cleanLooks({ frame: 3 })).toBeUndefined();
    expect(cleanLooks({ title: 'title-quiz-buddy' })).toEqual({ title: 'title-quiz-buddy' });
    expect(cleanLooks({ answer_effect: 'answer-spark', other: 'bad' })).toEqual({ answer_effect: 'answer-spark' });
  });
});
