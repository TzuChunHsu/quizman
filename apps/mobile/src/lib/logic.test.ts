import { describe, expect, it } from 'vitest';
import { formatDuration, ServerClock } from './clock.logic';
import { backoffMs, requestId, SeqTracker } from './ws.logic';

describe('ServerClock', () => {
  it('estimates offset from the lowest-RTT sample and computes remaining time', () => {
    const c = new ServerClock();
    c.sample(10_500, 10_000, 10_200); // rtt 200 → offset 400
    expect(c.skewMs).toBe(400);
    c.sample(20_000, 10_000, 15_000); // rtt 5000, ignored
    expect(c.skewMs).toBe(400);
    expect(c.remainingMs(11_000, 10_000)).toBe(600);
    expect(c.remainingMs(10_000, 10_000)).toBe(0);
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
  it('sanitises request ids', () => {
    expect(requestId('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d')).toBe('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');
    expect(requestId('x y/z.12345678')).toBe('xyz12345678');
  });
});
