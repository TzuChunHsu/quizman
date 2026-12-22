import { describe, expect, it } from 'vitest';
import { audioScene, musicAllowed, trimForTrack } from './music-scenes.logic';

describe('background music scenes', () => {
  const ranked = { kind: 'RANKED', roomId: 'rank-1' } as const;
  const room = { kind: 'ROOM', roomId: 'room-1' } as const;
  it('chooses distinct audio loops for solo, ranked and friend rooms', () => {
    expect(audioScene('run', '/run/run-1', null, null)).toBe('solo');
    expect(audioScene('match', '/match/rank-1', ranked, null)).toBe('stage');
    expect(audioScene('match', '/match/room-1', room, null)).toBe('friends');
  });
  it('plays the battle score while a match runs and the faster one on multiplied questions', () => {
    const at = (phase: 'fight' | 'final', path = '/match/room-1') => ({ path, phase });
    expect(audioScene('match', '/match/room-1', room, null, at('fight'))).toBe('stage');
    expect(audioScene('match', '/match/room-1', room, null, at('final'))).toBe('final');
    expect(audioScene('match', '/match/room-1', room, null, at('final', '/match/old'))).toBe('friends');
    expect(audioScene('match', '/match/room-1', room, '/match/room-1', at('final'))).toBe('results');
  });
  it('ignores stale tickets and result state belonging to some other screen or match', () => {
    expect(audioScene('match', '/match/another', room, null)).toBe('lobby');
    expect(audioScene('match', '/match/rank-1', ranked, '/match/room-1')).toBe('stage');
    expect(audioScene('match', '/match/room-1', room, '/match/room-1')).toBe('results');
    expect(audioScene('settings', '/settings', ranked, '/match/rank-1')).toBe('lobby');
  });
  it('keeps the existing server-side audio kill switch for all gameplay scenes', () => {
    for (const track of ['stage', 'final', 'friends', 'solo'] as const) {
      expect(musicAllowed(track, ['bgm_stage'])).toBe(true);
      expect(musicAllowed(track, ['bgm_lobby'])).toBe(false);
      expect(musicAllowed(track, undefined)).toBe(true);
    }
    expect(trimForTrack('stage')).toBeGreaterThan(trimForTrack('friends'));
  });
});
