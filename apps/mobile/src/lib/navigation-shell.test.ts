import { describe, expect, it } from 'vitest';
import {
  appTabForSegments,
  homeRankedOptions,
  isGameRoute,
  shouldLeaveFriendRoom,
  showAppTabs,
} from './navigation-shell.logic';

describe('mobile navigation shell', () => {
  it('keeps the tab bar in achievements and ordinary menus', () => {
    expect(showAppTabs(['achievements'], false)).toBe(true);
    expect(showAppTabs(['settings'], false)).toBe(true);
    expect(showAppTabs(['(tabs)', 'profile'], false)).toBe(true);
  });

  it('hides tabs during game routes, blocking loading and onboarding', () => {
    expect(showAppTabs(['run', '[runId]'], false)).toBe(false);
    expect(showAppTabs(['match', '[roomId]'], false)).toBe(false);
    expect(showAppTabs(['(tabs)', 'index'], true)).toBe(false);
    for (const route of ['classic', 'ranked', 'room', 'topic', 'tutorial'])
      expect(showAppTabs([route], false)).toBe(false);
    expect(showAppTabs(['welcome'], false)).toBe(false);
  });

  it('uses only the five real tabs and preserves the originating tab in submenus', () => {
    expect(appTabForSegments(['(tabs)', 'battle'], 'profile')).toBe('battle');
    expect(appTabForSegments(['achievements'], 'profile')).toBe('profile');
    expect(appTabForSegments(['settings'], undefined)).toBe('profile');
    expect(appTabForSegments(['wardrobe'], 'index')).toBe('shop');
    expect(appTabForSegments(['missions'], 'battle')).toBe('battle');
    expect(appTabForSegments(['(tabs)'], 'profile')).toBe('index');
  });

  it('only releases a known and unfinished friend room, never a ranked or stale ticket', () => {
    const room = { roomId: 'a', kind: 'ROOM' as const };
    const ranked = { roomId: 'a', kind: 'RANKED' as const };
    expect(shouldLeaveFriendRoom('a', room, undefined, false)).toBe(true);
    expect(shouldLeaveFriendRoom('a', ranked, undefined, false)).toBe(false);
    expect(shouldLeaveFriendRoom('a', room, 'RANKED', false)).toBe(false);
    expect(shouldLeaveFriendRoom('a', room, 'ROOM', true)).toBe(false);
    expect(shouldLeaveFriendRoom('b', room, 'ROOM', false)).toBe(false);
    expect(shouldLeaveFriendRoom('a', null, 'ROOM', false)).toBe(false);
  });

  it('treats only a game in play as another scene', () => {
    expect(['run', 'match'].every(isGameRoute)).toBe(true);
    expect(['(tabs)', 'topic', 'ranked', 'room', undefined].some(isGameRoute)).toBe(false);
  });

  it('keeps exactly the two direct home ranked mode choices', () => {
    expect(homeRankedOptions).toEqual([
      { mode: 'MULTIPLE_CHOICE', title: '選擇題', art: 'ranked' },
      { mode: 'TEXT_ENTRY', title: '極限攻防', art: 'duel' },
    ]);
  });
});
