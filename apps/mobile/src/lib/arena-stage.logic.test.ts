import { describe, expect, it } from 'vitest';
import { arenaQueueState } from './arena-stage.logic';

describe('arena queue availability', () => {
  it('cannot advertise entry while the server state is unknown or rejects the queue', () => {
    expect(arenaQueueState(undefined, true)).toBe('等待開放確認');
    expect(arenaQueueState(false, true)).toBe('休息中');
  });

  it('requires both server admission and the published schedule to show open', () => {
    expect(arenaQueueState(true, false)).toBe('休息中');
    expect(arenaQueueState(true, true)).toBe('開放配對');
  });
});
