import { describe, expect, it } from 'vitest';
import { linkProviders, showLinkReminder } from './link-reminder.logic';

describe('guest link reminder (Owner decision 2026-12-11)', () => {
  it('shows to a guest once per launch and never to a linked account', () => {
    expect(showLinkReminder({ isGuest: true }, false)).toBe(true);
    expect(showLinkReminder({ isGuest: true }, true)).toBe(false);
    expect(showLinkReminder({ isGuest: false }, false)).toBe(false);
    expect(showLinkReminder(null, false)).toBe(false);
  });

  it('offers Apple on iOS only, and Facebook only when the published config turns it on', () => {
    expect(linkProviders('ios')).toEqual(['apple', 'google']);
    expect(linkProviders('android')).toEqual(['google']);
    const on = { apple: true, google: true, facebook: true, email: false, guest: true };
    expect(linkProviders('ios', on)).toEqual(['apple', 'google', 'facebook']);
    expect(linkProviders('android', on)).toEqual(['google', 'facebook']);
  });
});

describe('published reminder settings (config auth.linkReminder)', () => {
  const H = 3_600_000;
  it('keeps the Owner rule by default: every launch, whatever the last close', () => {
    expect(showLinkReminder({ isGuest: true }, false, { enabled: true, minHoursBetween: 0 }, 1_000, 2_000)).toBe(true);
  });

  it('waits the configured gap after the last close on this device', () => {
    const s = { enabled: true, minHoursBetween: 24 };
    expect(showLinkReminder({ isGuest: true }, false, s, 0, 23 * H)).toBe(false);
    expect(showLinkReminder({ isGuest: true }, false, s, 0, 24 * H)).toBe(true);
    expect(showLinkReminder({ isGuest: true }, false, s, null, 0)).toBe(true);
    // closing it in this launch still hides it until the next launch
    expect(showLinkReminder({ isGuest: true }, true, s, null, 0)).toBe(false);
  });

  it('can be switched off, and never shows to a linked account', () => {
    expect(showLinkReminder({ isGuest: true }, false, { enabled: false, minHoursBetween: 0 })).toBe(false);
    expect(showLinkReminder({ isGuest: false }, false, { enabled: true, minHoursBetween: 0 })).toBe(false);
  });

  it('leaves hidden providers out of the link buttons', () => {
    expect(linkProviders('ios', { apple: true, google: false, facebook: true, email: false, guest: true })).toEqual([
      'apple',
      'facebook',
    ]);
    expect(linkProviders('android', { apple: true, google: true, facebook: false, email: false, guest: true })).toEqual(
      ['google'],
    );
  });
});
