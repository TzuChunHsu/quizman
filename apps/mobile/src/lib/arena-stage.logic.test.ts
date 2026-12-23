import { describe, expect, it } from 'vitest';
import { arenaQueueState, rankedAutoEntry, rankedAutoState } from './arena-stage.logic';

describe('arena queue availability', () => {
  it('cannot advertise entry while the server state is unknown or rejects the queue', () => {
    expect(arenaQueueState(undefined, true)).toBe('等待開放確認');
    expect(arenaQueueState(false, true)).toBe('準備中');
  });

  it('requires both server admission and the published schedule to show open', () => {
    expect(arenaQueueState(true, false)).toBe('休息中');
    expect(arenaQueueState(true, true)).toBe('開放配對');
  });
});

describe('explicit ranked entry', () => {
  it('waits for confirmed availability and accepts only an exact answer mode', () => {
    expect(rankedAutoEntry('1', undefined, 'TEXT_ENTRY')).toBe('TEXT_ENTRY');
    expect(rankedAutoEntry(undefined, '1', 'MULTIPLE_CHOICE')).toBe('MULTIPLE_CHOICE');
    expect(rankedAutoEntry('1', undefined, 'garbage')).toBeNull();
    expect(rankedAutoEntry(undefined, undefined, 'TEXT_ENTRY')).toBeNull();
    expect(rankedAutoState(undefined, true, false)).toBe('checking');
    expect(rankedAutoState(true, false, false)).toBe('stop');
    expect(rankedAutoState(false, true, false)).toBe('stop');
    expect(rankedAutoState(undefined, true, true)).toBe('stop');
    expect(rankedAutoState(true, true, false)).toBe('join');
  });
});
