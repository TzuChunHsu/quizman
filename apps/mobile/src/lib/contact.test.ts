import { describe, expect, it } from 'vitest';
import { STUDIO_CONTACT as SHARED } from '../../../../packages/shared/src/contact';
import { legalLinks, STUDIO_CONTACT, supportMailUrl } from './contact.logic';
import { apiErrorText } from './errors.logic';

describe('support by email (P0-06)', () => {
  it('uses the same studio address as the server', () => {
    expect(STUDIO_CONTACT).toEqual(SHARED);
  });

  it('builds a mail draft with the app version and the public id only', () => {
    const url = supportMailUrl('1.2.3', 'p-ab12cd');
    expect(url.startsWith(`mailto:${STUDIO_CONTACT.email}?subject=`)).toBe(true);
    const body = decodeURIComponent(new URL(url).searchParams.get('body') ?? '');
    expect(body).toContain('App 版本：1.2.3');
    expect(body).toContain('公開代號：p-ab12cd');
    expect(decodeURIComponent(supportMailUrl('1.2.3', null))).not.toContain('公開代號');
  });

  it('tells an old screen where support went', () => {
    expect(apiErrorText('MODE_DISABLED', { reason: 'SUPPORT_MOVED', contactEmail: 'x@example.com' })).toBe(
      '客服改用電子郵件，請寄信到 x@example.com。',
    );
  });
});

describe('legalLinks', () => {
  it('shows only https pages that were configured', () => {
    expect(legalLinks('', '')).toEqual([]);
    expect(legalLinks('https://codegi.org/privacy', ' https://codegi.org/terms ')).toEqual([
      { label: '隱私權政策', url: 'https://codegi.org/privacy' },
      { label: '服務條款', url: 'https://codegi.org/terms' },
    ]);
    expect(legalLinks('http://codegi.org/privacy', 'javascript:alert(1)')).toEqual([]);
    expect(legalLinks('https://user:pw@codegi.org/privacy', 'not a url')).toEqual([]);
  });
});
