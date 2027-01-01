/** Network grouping for the per-address limits and the website's human check (ADR 0052). */
import { describe, expect, it } from 'vitest';
import { networkKey, networkOf } from '../src/lib/ratelimit';
import { createTurnstile } from '../src/services/turnstile';

describe('networkOf', () => {
  it('keeps an IPv4 address and groups IPv6 by its /64', () => {
    expect(networkOf(' 203.0.113.9 ')).toBe('203.0.113.9');
    expect(networkOf('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2');
    expect(networkOf('2001:DB8:1:2::1')).toBe('2001:db8:1:2');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0');
    expect(networkOf('::1')).toBe('0:0:0:0');
    expect(networkOf('::ffff:203.0.113.9')).toBe('::ffff:203.0.113.9');
    for (const nothing of [undefined, '', ' ', 'x'.repeat(65)]) expect(networkOf(nothing)).toBeNull();
  });

  it('gives one key to a whole IPv6 connection, so changing the address resets nothing', async () => {
    const [a, b, c] = await Promise.all(['2001:db8:1:2::1', '2001:db8:1:2:ffff::9', '2001:db8:1:3::1'].map(networkKey));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('Turnstile', () => {
  const check = (answer: unknown) => {
    const sent: URLSearchParams[] = [];
    const human = createTurnstile({
      secret: 's',
      hostname: 'quizman.codegi.org',
      fetch: (async (_url: string, init: RequestInit) => {
        sent.push(init.body as URLSearchParams);
        if (answer instanceof Error) throw answer;
        return Response.json(answer);
      }) as never,
    });
    return { human, sent };
  };
  const good = { success: true, hostname: 'quizman.codegi.org', action: 'redeem' };

  it('accepts only a fresh token of our own page and form', async () => {
    const { human, sent } = check(good);
    expect(await human.verify('tok', '203.0.113.9')).toBe(true);
    expect(Object.fromEntries(sent[0]!)).toEqual({ secret: 's', response: 'tok', remoteip: '203.0.113.9' });
    for (const bad of [
      { ...good, success: false },
      { ...good, hostname: 'evil.test' },
      { ...good, action: 'login' },
      {},
    ])
      expect(await check(bad).human.verify('tok', undefined)).toBe(false);
  });

  it('refuses, and says why, when Cloudflare cannot be reached', async () => {
    await expect(check(new Error('down')).human.verify('tok', undefined)).rejects.toMatchObject({
      code: 'FEATURE_UNAVAILABLE',
    });
  });
});
