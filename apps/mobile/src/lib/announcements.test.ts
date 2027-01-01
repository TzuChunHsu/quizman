import { describe, expect, it } from 'vitest';
import {
  boardNotice,
  categoryLabel,
  groupNotices,
  noticeArtworkRatio,
  launchNotice,
  noticeDestination,
  noticeLabel,
  urgentNotice,
  type Notice,
} from './announcements.logic';

const base: Notice = { announcement_id: 'a', title: '維護通知', body: '今晚維護' };

describe('announcements logic', () => {
  it('labels categories and falls back for unknown ones', () => {
    expect(categoryLabel('MAINTENANCE')).toBe('維護');
    expect(categoryLabel(undefined)).toBe('公告');
    expect(categoryLabel('FUTURE_KIND')).toBe('公告');
    expect(categoryLabel('__proto__')).toBe('公告');
    expect(noticeLabel({ ...base, category: 'EVENT', read: false })).toBe('未讀・【活動】維護通知');
    expect(noticeLabel(base)).toBe('維護通知');
  });

  it('sends a notice only to listed screens or https pages', () => {
    expect(noticeDestination({ action_screen: 'TOPICS' }, 'ios')).toEqual({
      kind: 'screen',
      route: '/topics',
      label: '前往主題挑戰',
    });
    expect(noticeDestination({ action_screen: 'PURCHASE' }, 'ios')).toBeNull();
    expect(noticeDestination({ action_screen: '__proto__' }, 'ios')).toBeNull();
    expect(noticeDestination({ link_url: 'https://example.com/a' }, 'ios')).toMatchObject({ kind: 'link' });
    expect(noticeDestination({ link_url: 'http://example.com' }, 'ios')).toBeNull();
    expect(noticeDestination({ link_url: 'javascript:alert(1)' }, 'ios')).toBeNull();
    expect(noticeDestination({}, 'ios')).toBeNull();
  });

  it('shows a notice only once even when it appears in the pinned and regular lists', () => {
    const pinned = { ...base, pinned: true };
    const next = { ...base, announcement_id: 'b' };
    expect(groupNotices([pinned, pinned], [base, next, next])).toEqual({ pinned: [pinned], regular: [next] });
    expect(groupNotices(undefined, undefined)).toEqual({ pinned: [], regular: [] });
  });

  it('keeps tall or invalid article art inside the reading column', () => {
    expect(noticeArtworkRatio({ width: 1, height: 1000 })).toBe(0.8);
    expect(noticeArtworkRatio({ width: 3000, height: 20 })).toBe(2.4);
    expect(noticeArtworkRatio({ width: 900, height: 600 })).toBe(1.5);
    expect(noticeArtworkRatio({ width: 900, height: 0 })).toBe(1.5);
  });

  it('opens the urgent dialog only for an unread urgent notice not yet dismissed', () => {
    const urgent = { ...base, urgent: true, read: false };
    expect(urgentNotice(urgent, new Set())).toBe(urgent);
    expect(urgentNotice({ ...urgent, read: true }, new Set())).toBeNull();
    expect(urgentNotice({ ...urgent, read: null }, new Set())).toBeNull();
    expect(urgentNotice(urgent, new Set(['a']))).toBeNull();
    expect(urgentNotice({ ...base, read: false }, new Set())).toBeNull();
    expect(urgentNotice(undefined, new Set())).toBeNull();
  });
});

describe('operations-ready notices', () => {
  const base: Notice = { announcement_id: 'a', title: 'A', body: '', read: false };
  it('opens an unread urgent notice before a popup', () => {
    const urgent = { ...base, announcement_id: 'u', urgent: true };
    const popup = { ...base, announcement_id: 'p', popup: true };
    expect(launchNotice([urgent, popup], new Set())).toBe(urgent);
    expect(launchNotice([urgent, popup], new Set(['u']))).toBe(popup);
  });
  it('shows a popup once: never when read or dismissed this session', () => {
    const popup = { ...base, announcement_id: 'p', popup: true };
    expect(launchNotice([base, popup], new Set())).toBe(popup);
    expect(launchNotice([{ ...popup, read: true }], new Set())).toBeNull();
    expect(launchNotice([popup], new Set(['p']))).toBeNull();
    // an old server sends no read state: no popup rather than one on every launch
    expect(launchNotice([{ ...popup, read: null }], new Set())).toBeNull();
    expect(launchNotice(undefined, new Set())).toBeNull();
  });
  it('puts a home banner on the board ahead of newer notices', () => {
    const banner = { ...base, announcement_id: 'b', home_banner: true };
    expect(boardNotice([base, banner])).toBe(banner);
    expect(boardNotice([base])).toBe(base);
    expect(boardNotice([])).toBeUndefined();
  });
  it('opens the new in-app screens', () => {
    expect(noticeDestination({ action_screen: 'MISSIONS' }, 'ios')).toEqual({
      kind: 'screen',
      route: '/missions',
      label: '查看任務',
    });
    expect(noticeDestination({ action_screen: 'REDEEM' }, 'android')?.kind).toBe('screen');
    expect(noticeDestination({ action_screen: 'REDEEM' }, 'ios')).toBeNull();
  });
});
