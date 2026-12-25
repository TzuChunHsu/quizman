import { describe, expect, it } from 'vitest';
import {
  currentInvite,
  inviteGame,
  inviteKey,
  invitesWelcome,
  readInvites,
  type RoomInvite,
} from './room-invite.logic';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const invite = (id: string, left = 600): RoomInvite => ({
  invitationId: id,
  roomCode: 'ABCDEF',
  from: '抹茶三花',
  expiresAt: new Date(NOW + left * 1000).toISOString(),
  mode: 'QUIZ',
});

describe('room invitations', () => {
  it('shows the newest that is still open and was not answered', () => {
    const list = [invite('b'), invite('a')];
    expect(currentInvite(list, new Set(), NOW)?.invitationId).toBe('b');
    expect(currentInvite(list, new Set([inviteKey(list[0]!)]), NOW)?.invitationId).toBe('a');
    expect(currentInvite([invite('a', 3)], new Set(), NOW)).toBeUndefined();
  });
  it('shows an invitation again when the host sends it again', () => {
    const first = invite('a');
    const again = invite('a', 660);
    expect(currentInvite([again], new Set([inviteKey(first)]), NOW)).toBe(again);
  });
  it('never covers a game or the ranked queue', () => {
    expect(['match', 'run', 'ranked', 'r'].some(invitesWelcome)).toBe(false);
    expect([undefined, '(tabs)', 'missions', 'room', 'wardrobe'].every(invitesWelcome)).toBe(true);
  });
  it('reads only what it can use, from any server', () => {
    expect(readInvites(undefined)).toEqual([]);
    expect(readInvites([null, { invitationId: 'x' }, invite('a')])).toEqual([invite('a')]);
    expect(readInvites([{ ...invite('a'), mode: undefined }])[0]!.mode).toBeNull();
  });
  it('names the game', () => {
    expect([null, 'QUIZ', 'QUIZ_DUEL', 'CATEGORY_SURVIVAL'].map(inviteGame)).toEqual([
      '搶答比賽',
      '搶答比賽',
      '極限攻防',
      '逛三園',
    ]);
  });
});
