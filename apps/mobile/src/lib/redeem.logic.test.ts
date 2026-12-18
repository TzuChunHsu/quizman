import { describe, expect, it } from 'vitest';
import {
  groupedCode,
  isRedeemCodeShaped,
  normalizeRedeemInput,
  redeemEntryVisible,
  redeemErrorText,
  redeemSuccessText,
  RedeemKeys,
} from './redeem.logic';

describe('redemption codes', () => {
  it('normalises like the server and checks the shape', () => {
    expect(normalizeRedeemInput(' quiz-man 2027 ')).toBe('QUIZMAN2027');
    expect(normalizeRedeemInput('ab!c#d')).toBe('ABCD');
    expect(isRedeemCodeShaped('QUIZMAN2027')).toBe(true);
    expect(isRedeemCodeShaped('SHORT')).toBe(false);
    expect(normalizeRedeemInput('A'.repeat(40))).toHaveLength(32);
    expect(groupedCode('ABCDEFGHJK')).toBe('ABCD EFGH JK');
  });

  it('shows the entry on Android only, never to guests or while codes are closed', () => {
    const on = { enabled: true, iosEnabled: true, isGuest: false };
    expect(redeemEntryVisible({ ...on, platform: 'android' })).toBe(true);
    expect(redeemEntryVisible({ ...on, platform: 'ios' })).toBe(true);
    expect(redeemEntryVisible({ ...on, iosEnabled: false, platform: 'ios' })).toBe(false);
    expect(redeemEntryVisible({ ...on, iosEnabled: false, platform: 'android' })).toBe(true);
    expect(redeemEntryVisible({ ...on, platform: 'web' })).toBe(false);
    expect(redeemEntryVisible({ ...on, platform: 'android', isGuest: true })).toBe(false);
    expect(redeemEntryVisible({ ...on, enabled: false, platform: 'android' })).toBe(false);
  });

  it('explains every refusal in plain words', () => {
    expect(redeemErrorText('NOT_FOUND', { reason: 'INVALID' }, 'x')).toContain('不正確');
    expect(redeemErrorText('ALREADY_OWNED', { reason: 'ALREADY_REDEEMED' }, 'x')).toContain('兌換過');
    expect(redeemErrorText('RATE_LIMITED', { retryAfterMs: 1 }, 'x')).toContain('15 分鐘');
    expect(redeemErrorText('INTERNAL', undefined, 'fallback')).toBe('fallback');
  });

  it('describes what was granted, including credits that wait as pending', () => {
    const text = redeemSuccessText(
      {
        redemptionId: 'r',
        title: '新年禮',
        coins: 100,
        credits: { toFree: 1, toReserve: 0, pending: 1 },
        redeemedAt: '',
      },
      { coins: '柯基幣', play_credit: '靈感' },
    );
    expect(text).toBe('兌換成功：新年禮，得到 100 柯基幣、2 靈感（1 靈感已存進待領取）。');
  });

  it('reuses one key per code until the server answers', () => {
    let n = 0;
    const keys = new RedeemKeys(() => `k${++n}`);
    expect(keys.keyFor('AAAA1111')).toBe('k1');
    expect(keys.keyFor('AAAA1111')).toBe('k1'); // network retry: same key, so a lost response cannot pay twice
    expect(keys.keyFor('BBBB2222')).toBe('k2');
    keys.settle('AAAA1111');
    expect(keys.keyFor('AAAA1111')).toBe('k3');
    keys.clear();
    expect(keys.keyFor('BBBB2222')).toBe('k4');
  });
});

describe('V8 汪鑽 redemption', () => {
  it('names the gems a code gave', () => {
    expect(
      redeemSuccessText(
        {
          redemptionId: 'r',
          title: '開學禮',
          coins: 0,
          credits: { toFree: 0, toReserve: 0, pending: 0 },
          gems: 5,
          redeemedAt: '2026-12-17T00:00:00Z',
        },
        { coins: '柯基幣', play_credit: '靈感' },
      ),
    ).toBe('兌換成功：開學禮，得到 5 汪鑽。');
  });
});
