import { describe, expect, it } from 'vitest';
import { pushRoute, pushSendId, shouldAskForPush } from './push.logic';
import { toggleValue } from './settings.logic';

describe('a tapped notification', () => {
  it('opens the room, a listed screen or the front page, and nothing else', () => {
    expect(pushRoute({ room: 'ABCDEF', screen: 'SHOP' })).toBe('/r/ABCDEF');
    expect(pushRoute({ room: '../store' })).toBe('/');
    expect(pushRoute({ screen: 'MISSIONS' })).toBe('/missions');
    expect(pushRoute({ screen: 'constructor' })).toBe('/');
    expect(pushRoute(null)).toBe('/');
    expect(pushSendId({ sendId: 'x' })).toBeNull();
    expect(pushSendId({ sendId: '6f0c5a3e-1111-4222-8333-444455556666' })).toBe('6f0c5a3e-1111-4222-8333-444455556666');
  });
});

describe('asking for the permission', () => {
  const s = { offered: true, permission: 'undetermined' as const, asked: false, from: '/match/1', to: '/' };
  it('happens once, after a game, and only while the system can still ask', () => {
    expect(shouldAskForPush(s)).toBe(true);
    expect(shouldAskForPush({ ...s, from: '/shop' })).toBe(false);
    expect(shouldAskForPush({ ...s, to: '/run/2' })).toBe(false);
    expect(shouldAskForPush({ ...s, asked: true })).toBe(false);
    expect(shouldAskForPush({ ...s, permission: 'denied' })).toBe(false);
    expect(shouldAskForPush({ ...s, permission: null })).toBe(false);
    expect(shouldAskForPush({ ...s, offered: false })).toBe(false);
  });
  it('every kind is on until the player turns it off', () => {
    expect(toggleValue({}, {} as never, 'pushDaily')).toBe(true);
    expect(toggleValue({ pushDaily: false }, {} as never, 'pushDaily')).toBe(false);
  });
});
