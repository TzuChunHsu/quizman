import { describe, expect, it } from 'vitest';
import { formatDuration, ServerClock } from './clock.logic';
import {
  backoffMs,
  lockedUserIds,
  queueProbe,
  renewalIsFinal,
  requestId,
  roomStartBlock,
  roomErrorText,
  SeqTracker,
} from './ws.logic';

it('matches the host start gate including disconnected players and shared entry', () => {
  const host = { userId: 'h', connected: true, ready: false },
    guest = { ...host, userId: 'g' };
  const ready = [host, { ...guest, ready: true }];
  expect(roomStartBlock('LOBBY', [host, { ...guest, connected: false }], 'h')).toContain('2 人');
  expect(roomStartBlock('LOBBY', [host, guest], 'h')).toContain('1 人準備');
  expect(roomStartBlock('LOBBY', ready, 'h', 'OPEN')).toContain('支付');
  expect(roomStartBlock('LOBBY', ready, 'h', 'HELD')).toBeNull();
  expect(roomStartBlock('LOBBY', ready, 'h')).toBeNull();
  expect(roomStartBlock('WAITING', ready, 'h')).toBeTruthy();
});

describe('ServerClock', () => {
  it('estimates offset from the lowest-RTT sample and computes remaining time', () => {
    const c = new ServerClock();
    c.sample(10_500, 10_000, 10_200); // rtt 200 → offset 400
    expect(c.skewMs).toBe(400);
    c.sample(20_000, 10_000, 15_000); // rtt 5000, worse than the window's best
    expect(c.skewMs).toBe(400);
    c.sample(30_000, 20_000, 20_900); // rtt 900 used to overwrite a 200 ms estimate; it no longer does
    expect(c.skewMs).toBe(400);
    expect(c.remainingMs(11_000, 10_000)).toBe(600);
    expect(c.remainingMs(10_000, 10_000)).toBe(0);
  });
  it('ignores unusable samples', () => {
    const c = new ServerClock();
    c.sample(10_500, 10_000, 10_200);
    c.sample(Number.NaN, 10_000, 10_100);
    c.sample(99_000, 10_000, 9_000); // received before sent
    c.sample(99_000, 10_000, 30_000); // rtt 20 s
    expect(c.skewMs).toBe(400);
  });
  it('lets an old best sample age out of the window', () => {
    const c = new ServerClock();
    c.sample(10_500, 10_000, 10_100); // rtt 100 → offset 450
    for (let i = 0; i < ServerClock.WINDOW; i++) c.sample(100_000 + 1_300, 100_000, 100_300); // rtt 300 → offset 1150
    expect(c.skewMs).toBe(1150);
  });
  it('formats durations', () => {
    expect(formatDuration(61_000)).toBe('01:01');
    expect(formatDuration(3_600_000)).toBe('1:00:00');
    expect(formatDuration(-5)).toBe('00:00');
  });
});

describe('ws helpers', () => {
  it('backs off exponentially with a cap', () => {
    expect(backoffMs(0, () => 1)).toBe(500);
    expect(backoffMs(3, () => 1)).toBe(4000);
    expect(backoffMs(10, () => 1)).toBe(8000);
    expect(backoffMs(10, () => 0)).toBe(4000);
  });
  it('drops duplicates and detects gaps', () => {
    const t = new SeqTracker();
    expect(t.accept(1)).toBe('apply');
    expect(t.accept(1)).toBe('duplicate');
    expect(t.accept(2)).toBe('apply');
    expect(t.accept(5)).toBe('gap');
    expect(t.accept(4)).toBe('duplicate');
  });
  it('lets control replies through and re-bases on a snapshot', () => {
    const t = new SeqTracker();
    expect(t.classify('LOBBY', 3)).toBe('apply');
    // an ERROR carries the current seq (3) without consuming it: it must still reach the screen
    expect(t.classify('ERROR', 3)).toBe('apply');
    expect(t.classify('PONG', 0)).toBe('apply');
    expect(t.classify('QUEUE_STATUS', 1)).toBe('apply');
    expect(t.lastSeq).toBe(3);
    expect(t.classify('LOBBY', 4)).toBe('apply');
    expect(t.classify('LOBBY', 4)).toBe('duplicate');
    // a snapshot is authoritative: the next broadcast after it applies even if the server's counter was lower
    expect(t.classify('SNAPSHOT', 2)).toBe('apply');
    expect(t.classify('LOBBY', 3)).toBe('apply');
  });
  it('shows room errors in Chinese, never the raw server text', () => {
    expect(roomErrorText('INVALID_STATE', 'need at least 2 players')).toBe('至少需要 2 位玩家才能開始。');
    expect(roomErrorText('INVALID_STATE', 'everyone must be ready')).toBe('還有人沒按「準備」。');
    expect(roomErrorText('POOL_UNAVAILABLE', 'pool too small for 10 questions')).toBe('題庫暫時不足，這一局無法開始。');
    expect(roomErrorText('RATE_LIMITED', 'emote cooldown')).toBe('表情送太快了，稍等一下。');
    expect(roomErrorText('FORBIDDEN', 'not in room')).toBe('你不在這個房間裡。');
    expect(roomErrorText('SOMETHING_NEW', 'internal detail')).toBe('操作無法完成，請再試一次。');
  });
  it('stops reconnecting only when the ticket renewal is refused, not on transient trouble', () => {
    expect(renewalIsFinal('FORBIDDEN')).toBe(true); // no longer a member / room closed
    expect(renewalIsFinal('BANNED')).toBe(true);
    expect(renewalIsFinal('NETWORK')).toBe(false);
    expect(renewalIsFinal('TEMPORARY_UNAVAILABLE')).toBe(false);
    expect(renewalIsFinal('RATE_LIMITED')).toBe(false);
  });
  it('sanitises request ids', () => {
    expect(requestId('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d')).toBe('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');
    expect(requestId('x y/z.12345678')).toBe('xyz12345678');
  });
});

describe('lockedUserIds', () => {
  it('reads a batch, a single id from an older server, and ignores anything else', () => {
    expect(lockedUserIds({ questionIndex: 0, userIds: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(lockedUserIds({ questionIndex: 0, userId: 'a' })).toEqual(['a']);
    expect(lockedUserIds({ questionIndex: 0, userIds: ['a', 3] })).toEqual(['a']);
    expect(lockedUserIds({ questionIndex: 0 })).toEqual([]);
  });
});

describe('queueProbe (ADR 0025)', () => {
  it('echoes only a well-formed nonce from QUEUE_STATUS', () => {
    expect(queueProbe({ type: 'QUEUE_STATUS', payload: { status: 'SEARCHING', probe: 'abcdEF12_-345678' } })).toBe(
      'abcdEF12_-345678',
    );
    expect(queueProbe({ type: 'QUEUE_STATUS', payload: { status: 'SEARCHING' } })).toBeNull();
    expect(queueProbe({ type: 'QUEUE_STATUS', payload: { probe: 'short' } })).toBeNull();
    expect(queueProbe({ type: 'QUEUE_STATUS', payload: { probe: '<script>alert(1)</script>' } })).toBeNull();
    expect(queueProbe({ type: 'PONG', payload: { probe: 'abcdEF12_-345678' } })).toBeNull();
    expect(queueProbe({ type: 'QUEUE_STATUS', payload: null })).toBeNull();
  });
});
