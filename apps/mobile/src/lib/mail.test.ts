import { describe, expect, it } from 'vitest';
import {
  attachmentParts,
  badgeText,
  claimAllText,
  claimErrorText,
  expiryText,
  historyReward,
  mailHistoryPath,
  sentText,
  sortMail,
  type MailItem,
} from './mail.logic';

const names = { coins: '柯基幣', play_credit: '靈感' };
const now = Date.parse('2026-12-11T12:00:00Z'); // 20:00 Taipei
const mail = (o: Partial<MailItem>): MailItem => ({
  mailId: 'm',
  kind: 'NOTICE',
  title: 't',
  body: 'b',
  attachments: { coins: 0, credits: 0 },
  sentAt: '2026-12-11T01:00:00Z',
  expiresAt: null,
  read: false,
  claimed: false,
  claimable: false,
  ...o,
});

describe('mail view logic', () => {
  it('dates follow Taipei days', () => {
    expect(sentText('2026-12-11T01:00:00Z', now)).toBe('今天');
    expect(sentText('2026-12-10T15:59:00Z', now)).toBe('昨天'); // 23:59 Taipei on the 10th
    expect(sentText('2026-12-10T16:00:00Z', now)).toBe('今天'); // 00:00 Taipei on the 11th
    expect(sentText('2026-12-01T05:00:00Z', now)).toBe('12/1');
  });

  it('shows a deadline only for open rewards close to expiry', () => {
    const exp = (ms: number) => new Date(now + ms).toISOString();
    expect(expiryText({ expiresAt: exp(30 * 60_000), claimable: true }, now)).toBe('1 小時內到期');
    expect(expiryText({ expiresAt: exp(5 * 3_600_000), claimable: true }, now)).toBe('5 小時後到期');
    expect(expiryText({ expiresAt: exp(2.5 * 86_400_000), claimable: true }, now)).toBe('3 天後到期');
    expect(expiryText({ expiresAt: exp(30 * 86_400_000), claimable: true }, now)).toBeNull();
    expect(expiryText({ expiresAt: exp(3_600_000), claimable: false }, now)).toBeNull();
    expect(expiryText({ expiresAt: exp(-1), claimable: true }, now)).toBe('已過期');
  });

  it('names attachments with the configured resource names', () => {
    expect(attachmentParts({ coins: 1200, credits: 3 }, names)).toEqual([
      { kind: 'coins', text: '柯基幣 ×1,200' },
      { kind: 'play_credit', text: '靈感 ×3' },
    ]);
    expect(attachmentParts({ coins: 0, credits: 0 }, names)).toEqual([]);
  });

  it('puts open rewards first, then unread, and keeps server order inside each group', () => {
    const items = [
      mail({ mailId: 'read', read: true }),
      mail({ mailId: 'unread' }),
      mail({ mailId: 'reward', claimable: true, read: true }),
      mail({ mailId: 'unread2' }),
    ];
    expect(sortMail(items).map((m) => m.mailId)).toEqual(['reward', 'unread', 'unread2', 'read']);
  });

  it('words claim-all results and the envelope badge', () => {
    expect(claimAllText({ claimed: [{}], failed: [], totals: { coins: 300, credits: 2 } }, names)).toBe(
      '領到 柯基幣 300、靈感 2。',
    );
    expect(
      claimAllText(
        { claimed: [], failed: [{ mailId: 'x', code: 'EXPIRED' }], totals: { coins: 0, credits: 0 } },
        names,
      ),
    ).toBe('沒有可以領的附件。有 1 封沒領成功，稍後再試。');
    expect(badgeText({ unread: 4, claimable: 2 })).toBe('2');
    expect(badgeText({ unread: 4, claimable: 0 })).toBe('4');
    expect(badgeText({ unread: 0, claimable: 0 })).toBeNull();
    expect(badgeText({ unread: 120, claimable: 0 })).toBe('99+');
  });
});

describe('reward history', () => {
  it('builds the page path with an encoded cursor', () => {
    expect(mailHistoryPath(null)).toBe('/v1/me/mail/history');
    expect(mailHistoryPath('1765900000000_abc')).toBe('/v1/me/mail/history?cursor=1765900000000_abc');
  });
  it('words the reward of one claimed mail', () => {
    const names = { coins: '好寶寶貼紙', play_credit: '愛的小手' };
    expect(historyReward({ coins: 100, credits: 2 }, names)).toBe('好寶寶貼紙 ×100、愛的小手 ×2');
    expect(historyReward({ coins: 0, credits: 0 }, names)).toBe('（沒有附件）');
  });
  it('explains a used-up budget and keeps other errors', () => {
    expect(claimErrorText('INVALID_STATE', 'x')).toMatch(/發完/);
    expect(claimErrorText('EXPIRED', 'x')).toBe('x');
    expect(claimErrorText(undefined, 'x')).toBe('x');
  });
});

describe('V8 汪鑽 attachments', () => {
  it('shows gems as their own chip, in the configured name or the product name', () => {
    expect(attachmentParts({ coins: 0, credits: 0, gems: 20 }, { ...names, gems: '紅筆100分' })).toEqual([
      { kind: 'gems', text: '紅筆100分 ×20' },
    ]);
    expect(attachmentParts({ coins: 10, credits: 0, gems: 5 }, names).map((p) => p.text)).toEqual([
      '柯基幣 ×10',
      '汪鑽 ×5',
    ]);
    expect(attachmentParts({ coins: 10, credits: 0 }, names)).toHaveLength(1);
  });

  it('counts gems in the claim-all line and in the history', () => {
    expect(claimAllText({ claimed: [], failed: [], totals: { coins: 0, credits: 0, gems: 7 } } as never, names)).toBe(
      '領到 汪鑽 7。',
    );
    expect(historyReward({ coins: 0, credits: 0, gems: 3 }, names)).toBe('汪鑽 ×3');
  });
});
