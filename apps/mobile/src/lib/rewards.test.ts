import { describe, expect, it } from 'vitest';
import { claimedText, claimRefusedText, rewardParts, rewardText } from './rewards.logic';

const names = { coins: '金幣', play_credit: '靈感', gems: '汪鑽' };

describe('reward wording', () => {
  it('lists parts in a fixed order and names items by type', () => {
    expect(
      rewardParts({ items: ['t1'], gems: 10, coins: 1200, credits: 1 }, names, {
        t1: { name: '小學霸', type: 'title' },
      }),
    ).toEqual(['金幣 ×1,200', '靈感 ×1', '汪鑽 ×10', '稱號「小學霸」']);
  });
  it('falls back when an item name is unknown, and is empty for no reward', () => {
    expect(rewardText({ items: ['x'] }, names)).toBe('限定造型');
    expect(rewardText(null, names)).toBe('');
    expect(rewardText({ coins: 0 }, names)).toBe('');
  });
  it('describes a payout with duplicates and withheld gems', () => {
    const t = claimedText(
      { coins: 50, credits: 0, gems: 0, items: { granted: [], duplicates: ['a'], skipped: [] }, gemsWithheld: 10 },
      names,
    );
    expect(t).toContain('領到 金幣 ×50');
    expect(t).toContain('已擁有');
    expect(t).toContain('綁定帳號後才能領 汪鑽');
  });
  it('says so when the claim was already made', () => {
    expect(
      claimedText(
        { coins: 0, credits: 0, gems: 0, items: { granted: [], duplicates: [], skipped: [] }, alreadyClaimed: true },
        names,
      ),
    ).toContain('領過');
  });
  it('maps refusal codes', () => {
    expect(claimRefusedText('GUEST_NOT_ALLOWED', 'x')).toContain('綁定');
    expect(claimRefusedText('EXPIRED', 'x')).toContain('結束');
    expect(claimRefusedText('OTHER', 'x')).toBe('x');
  });
});
