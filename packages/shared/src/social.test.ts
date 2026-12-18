import { describe, expect, it } from 'vitest';
import {
  FRIEND_CODE_ALPHABET,
  FRIEND_CODE_RE,
  friendCodeFrom,
  formatFriendCode,
  normalizeFriendCode,
  ReferralBindReqZ,
  ReferralDraftZ,
} from './index';

const ID = '00000000-0000-4000-8000-000000000001';

describe('friend codes', () => {
  it('use 31 symbols without 0, O, 1, I or L', () => {
    expect(FRIEND_CODE_ALPHABET).toHaveLength(31);
    for (const c of '0O1IL') expect(FRIEND_CODE_ALPHABET).not.toContain(c);
    expect(new Set(FRIEND_CODE_ALPHABET).size).toBe(31);
  });

  it('rejection sampling discards bytes at or above 248 and stays uniform', () => {
    // bytes 248..255 would bias the first symbols; a source of only those plus one valid byte yields that symbol
    let calls = 0;
    const src = (n: number) => {
      calls++;
      return Uint8Array.from({ length: n }, (_, i) => (i % 2 ? 250 : 31));
    };
    expect(friendCodeFrom(src)).toBe('A'.repeat(8));
    expect(calls).toBe(1);
    const counts = new Map<string, number>();
    for (let i = 0; i < 4000; i++)
      for (const c of friendCodeFrom((n) => crypto.getRandomValues(new Uint8Array(n))))
        counts.set(c, (counts.get(c) ?? 0) + 1);
    expect(counts.size).toBe(31);
    const expected = (4000 * 8) / 31;
    for (const n of counts.values()) expect(Math.abs(n - expected) / expected).toBeLessThan(0.2);
  });

  it('normalizes what players type and formats for display', () => {
    const code = friendCodeFrom((n) => crypto.getRandomValues(new Uint8Array(n)));
    expect(code).toMatch(FRIEND_CODE_RE);
    expect(normalizeFriendCode(` ${formatFriendCode(code).toLowerCase()} `)).toBe(code);
    expect(normalizeFriendCode('ＡＢＣＤ－２３４５'.replace('－', '-'))).toBe('ABCD2345');
    expect(normalizeFriendCode('ABCD-0000')).toBeNull();
    expect(normalizeFriendCode('ABC')).toBeNull();
  });

  it('binding needs an explicit confirmation', () => {
    expect(ReferralBindReqZ.safeParse({ code: 'ABCD2345' }).success).toBe(false);
    expect(ReferralBindReqZ.safeParse({ code: 'abcd-2345', confirm: true }).data?.code).toBe('ABCD2345');
  });
});

describe('referral drafts', () => {
  const base = {
    campaignId: ID,
    title: '好友集結大作戰',
    startsAt: '2027-01-01T00:00:00Z',
    endsAt: '2027-02-01T00:00:00Z',
    inviteeMailCampaign: ID,
    editedBy: ID,
  };
  it('fills documented defaults', () => {
    expect(ReferralDraftZ.parse(base)).toMatchObject({
      qualifyMinGames: 3,
      qualifyMinDays: 2,
      qualifyWindowDays: 30,
      maxRewardedInvites: 50,
      reviewBindsPerDay: 10,
      milestones: [],
    });
  });
  it('refuses inverted schedules, more days than games, no reward and unordered milestones', () => {
    expect(ReferralDraftZ.safeParse({ ...base, endsAt: base.startsAt }).success).toBe(false);
    expect(ReferralDraftZ.safeParse({ ...base, qualifyMinGames: 2, qualifyMinDays: 3 }).success).toBe(false);
    expect(ReferralDraftZ.safeParse({ ...base, inviteeMailCampaign: null }).success).toBe(false);
    expect(
      ReferralDraftZ.safeParse({
        ...base,
        milestones: [
          { count: 3, mailCampaignId: ID },
          { count: 3, mailCampaignId: ID },
        ],
      }).success,
    ).toBe(false);
  });
});
