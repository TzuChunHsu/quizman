import { describe, expect, it } from 'vitest';
import { bonusText, itemName, referencePrice, sortStore, type GemPackRow } from './store.logic';

const rows: GemPackRow[] = [
  { platform: 'app_store', product_id: 'quizman.gems.1250', gems: 1250 },
  { platform: 'app_store', product_id: 'quizman.gems.100', gems: 100 },
  { platform: 'app_store', product_id: 'quizman.gems.600', gems: 600, recommended: true },
  {
    platform: 'app_store',
    product_id: 'quizman.starter.icebreaker',
    gems: 150,
    extras: { kind: 'STARTER', label: '破冰首儲包', credits: 10, itemIds: ['frame-geo-neon-corgi'], passDays: 0 },
  },
  {
    platform: 'app_store',
    product_id: 'quizman.club.30d',
    gems: 100,
    extras: { kind: 'CLUB_PASS', label: 'QuizMan 俱樂部月卡', credits: 0, itemIds: [], passDays: 30 },
  },
  { platform: 'play_store', product_id: 'quizman.gems.100', gems: 100 },
];

describe('store page', () => {
  it('splits starter, club and packs for this platform, packs ascending', () => {
    const s = sortStore(rows, 'app_store');
    expect(s.starter?.product_id).toBe('quizman.starter.icebreaker');
    expect(s.club?.product_id).toBe('quizman.club.30d');
    expect(s.packs.map((p) => p.gems)).toEqual([100, 600, 1250]);
    expect(sortStore(rows, 'play_store').starter).toBeNull();
  });

  it('uses the spec reference prices', () => {
    expect(referencePrice(rows[1]!)).toBe('NT$33');
    expect(referencePrice(rows[2]!)).toBe('NT$170');
    expect(referencePrice(rows[3]!)).toBe('NT$33');
    expect(referencePrice(rows[4]!)).toBe('NT$120');
    expect(referencePrice({ platform: 'x', product_id: 'y', gems: 7 })).toBeNull();
  });

  it('shows the bonus over the base rate, never on the base pack', () => {
    expect(bonusText(rows[1]!)).toBeNull();
    expect(bonusText(rows[2]!)).toBe('多送 16%');
    expect(bonusText(rows[3]!)).toBeNull();
  });

  it('names the starter frame', () => {
    expect(itemName('frame-geo-neon-corgi')).toContain('幾何霓虹柯基');
    expect(itemName('x')).toBe('限定造型');
  });
});
