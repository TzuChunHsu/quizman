import { describe, expect, it } from 'vitest';
import { linkProviders, showLinkReminder } from './link-reminder.logic';

describe('guest link reminder (Owner decision 2026-12-11)', () => {
  it('shows to a guest once per launch and never to a linked account', () => {
    expect(showLinkReminder({ isGuest: true }, false)).toBe(true);
    expect(showLinkReminder({ isGuest: true }, true)).toBe(false);
    expect(showLinkReminder({ isGuest: false }, false)).toBe(false);
    expect(showLinkReminder(null, false)).toBe(false);
  });

  it('offers Apple on iOS only', () => {
    expect(linkProviders('ios')).toEqual(['apple', 'google', 'facebook']);
    expect(linkProviders('android')).toEqual(['google', 'facebook']);
  });
});
