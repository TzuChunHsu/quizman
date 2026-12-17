import { describe, expect, it } from 'vitest';
import { categoryLabel, noticeDestination, noticeLabel, urgentNotice, type Notice } from './announcements.logic';

const base: Notice = { announcement_id: 'a', title: '維護通知', body: '今晚維護' };

describe('announcements logic', () => {
  it('labels categories and falls back for unknown ones', () => {
    expect(categoryLabel('MAINTENANCE')).toBe('維護');
    expect(categoryLabel(undefined)).toBe('公告');
    expect(categoryLabel('FUTURE_KIND')).toBe('公告');
    expect(noticeLabel({ ...base, category: 'EVENT', read: false })).toBe('未讀・【活動】維護通知');
    expect(noticeLabel(base)).toBe('維護通知');
  });

  it('sends a notice only to listed screens or https pages', () => {
    expect(noticeDestination({ action_screen: 'TOPICS' })).toEqual({
      kind: 'screen',
      route: '/topics',
      label: '前往主題挑戰',
    });
    expect(noticeDestination({ action_screen: 'PURCHASE' })).toBeNull();
    expect(noticeDestination({ link_url: 'https://example.com/a' })).toMatchObject({ kind: 'link' });
    expect(noticeDestination({ link_url: 'http://example.com' })).toBeNull();
    expect(noticeDestination({ link_url: 'javascript:alert(1)' })).toBeNull();
    expect(noticeDestination({})).toBeNull();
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
