import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, catalogProblems } from './achievements';
import {
  BUNDLE_DISCOUNT,
  LEGENDARY_PRICE,
  LEGENDARY_WAVE,
  PACK_ONLY_ITEMS,
  FREE_DEFAULT_ITEMS,
  MISSION_SEED_POOL,
  TITLE_CATALOG,
  buildCatalogSeed,
  seedPrice,
  type SeedFile,
  type SeedRarity,
} from './catalog-seed';
import { DEFAULT_CONFIG, DEFAULT_STORE_PRODUCTS, GEM_LADDER } from './config/schema';
import { MissionCatalogZ } from './missions';

const file = fileURLToPath(new URL('../../../infra/directus/schema/seed-items.json', import.meta.url));
const raw = readFileSync(file, 'utf8');
const seed = JSON.parse(raw) as SeedFile;
const shop = seed.items.filter((r) => r.collection === 'ka_shop_items').map((r) => r.item);
const shopIds = new Set(shop.map((i) => String(i.id)));
const sellable = shop.filter((i) => typeof i.price === 'number' && !i.unlock_only && !i.is_default);

describe('operations-ready launch catalog (seed-items.json)', () => {
  it('is what the generator writes (run pnpm catalog:seed after changing catalog-seed.ts)', () => {
    expect(JSON.stringify(buildCatalogSeed(seed, ACHIEVEMENTS))).toBe(JSON.stringify(seed));
  });
  it('has the launch counts of §10', () => {
    expect(sellable.length).toBeGreaterThanOrEqual(60);
    expect(shop.filter((i) => i.type === 'bundle' && i.price).length).toBeGreaterThanOrEqual(2);
    expect(shop.filter((i) => i.type === 'title').length).toBe(TITLE_CATALOG.length);
    expect(TITLE_CATALOG.length).toBeGreaterThanOrEqual(36);
    expect(MISSION_SEED_POOL.filter((m) => m.period === 'DAILY').length).toBeGreaterThanOrEqual(20);
    expect(MISSION_SEED_POOL.filter((m) => m.period === 'WEEKLY').length).toBeGreaterThanOrEqual(10);
    expect(seed.items.filter((r) => r.collection === 'ka_achievements').length).toBe(ACHIEVEMENTS.length);
  });
  it('prices every item from the approved table and never prices an unlock-only or default item', () => {
    for (const i of shop) {
      if (i.id === 'frame-geo-neon-corgi') continue; // starter-pack frame, kept as the Owner configured it
      if (FREE_DEFAULT_ITEMS.includes(String(i.id))) {
        expect(i.is_default, String(i.id)).toBe(true);
        expect(i.price, String(i.id)).toBeUndefined();
        continue;
      }
      if (i.unlock_only) {
        expect(i.price, String(i.id)).toBeUndefined();
        expect(i.acquisition, String(i.id)).not.toContain('SHOP');
        expect(i.shop_section, String(i.id)).toBeUndefined();
        continue;
      }
      if (i.type === 'bundle') {
        // one currency for the whole set, so a player who has a part can still buy the others
        const parts = (i.bundle_items as string[]).map((id) => shop.find((x) => x.id === id)!);
        expect(i.currency).toBe(parts.some((p) => p.currency === 'gems') ? 'gems' : 'coins');
        continue;
      }
      const p = LEGENDARY_WAVE.some(([id]) => id === i.id)
        ? LEGENDARY_PRICE
        : seedPrice(String(i.type), i.rarity as SeedRarity);
      expect(p, String(i.id)).not.toBeNull();
      expect({ price: i.price, currency: i.currency }, String(i.id)).toEqual(p);
    }
  });
  it('prices bundles at about three quarters of their parts in 汪鑽', () => {
    expect(BUNDLE_DISCOUNT).toBe(0.75);
    const b = shop.find((i) => i.id === 'bundle-midnight-stage-black-gold')!;
    expect(b.price).toBe(740);
    expect((b.bundle_items as string[]).every((id) => shopIds.has(id))).toBe(true);
  });
  it('keeps the legendary achievement cosmetics unlock-only', () => {
    for (const id of ['avatar-corgi-champion', 'frame-glory-crown', 'nameplate-streak-breaker']) {
      const i = shop.find((x) => x.id === id);
      expect(i?.unlock_only, id).toBe(true);
      expect(i?.acquisition, id).toEqual(['ACHIEVEMENT']);
    }
  });
  it('sells the first legendary wave and keeps two of them for 皇家典藏箱', () => {
    const wave = LEGENDARY_WAVE.map(([id]) => shop.find((x) => x.id === id)!);
    expect(wave.filter((i) => i.price === 680 && i.shop_section === 'ROTATION')).toHaveLength(12);
    const packed = wave.filter((i) => i.unlock_only).map((i) => String(i.id));
    expect(packed).toEqual(['frame-legendary-156', 'nameplate-legendary-190']);
    expect(packed.every((id) => PACK_ONLY_ITEMS.includes(id))).toBe(true);
  });
  it('gives more 汪鑽 per NT$ on every step of the ladder, and the pass beats every plain pack', () => {
    const rate = GEM_LADDER.map(([gems, twd]) => gems / twd);
    expect(rate).toEqual([...rate].sort((a, b) => a - b));
    const pass = DEFAULT_STORE_PRODUCTS.find((p) => p.kind === 'CLUB_PASS')!;
    const total = pass.gems + pass.bonusGems + DEFAULT_CONFIG.shop.clubPass.dailyGems * pass.passDays;
    expect(total / pass.refTwd).toBeGreaterThan(1.5 * rate.at(-1)!);
  });
  it('rewards only items the catalog carries', () => {
    expect(catalogProblems(ACHIEVEMENTS, { itemIds: shopIds })).toEqual([]);
    for (const m of MISSION_SEED_POOL) for (const id of m.reward.items ?? []) expect(shopIds.has(id), id).toBe(true);
    for (const id of DEFAULT_CONFIG.missions.weeklyDesignatedItems) expect(shopIds.has(id), id).toBe(true);
    expect(MissionCatalogZ.safeParse(MISSION_SEED_POOL).success).toBe(true);
  });
  it('pays missions within the §3 bands and keeps ranked missions away from guests', () => {
    for (const m of MISSION_SEED_POOL) {
      const coins = m.reward.coins ?? 0;
      if (m.period === 'DAILY') {
        expect(coins === 0 ? m.reward.credits === 1 : coins >= 40 && coins <= 80, m.missionId).toBe(true);
      } else {
        expect(coins, m.missionId).toBeGreaterThanOrEqual(200);
        expect(coins, m.missionId).toBeLessThanOrEqual(400);
      }
      expect(m.reward.gems ?? 0, m.missionId).toBe(0);
      if (m.metric === 'rankedWins' || m.metric === 'streakBreaks' || m.scope === 'RANKED')
        expect(m.guests, m.missionId).toBe(false);
    }
  });
  it('sells no title: each one is the free default, an achievement, or from an event, a pack or a level', () => {
    expect(TITLE_CATALOG.filter((t) => (t.acquisition as string[]).includes('SHOP'))).toEqual([]);
    expect(TITLE_CATALOG.filter((t) => t.acquisition[0] === 'DEFAULT').map((t) => t.id)).toEqual(['title-quiz-you']);
    const given = new Set(ACHIEVEMENTS.flatMap((x) => x.reward?.items ?? []));
    for (const t of TITLE_CATALOG.filter((x) => x.acquisition[0] === 'ACHIEVEMENT'))
      expect(given.has(t.id), `${t.id} is given by an achievement`).toBe(true);
    expect(new Set(TITLE_CATALOG.map((t) => t.name)).size).toBe(TITLE_CATALOG.length);
  });
});
