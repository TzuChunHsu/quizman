import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COSMETIC_RENDER_DEFAULTS,
  COSMETIC_TYPE_DATA,
  COSMETIC_TYPES,
  cosmeticBudgetProblems,
  defaultCosmeticBudgets,
  isAllowedCosmeticCdn,
  resolveRender,
  variantBudget,
  variantSpec,
  variantsFor,
  COSMETIC_DEFAULT_CDN,
} from './registry';

const repo = join(__dirname, '../../../..');

describe('cosmetic registry', () => {
  it('lists the twelve shop types', () => {
    expect(COSMETIC_TYPES).toHaveLength(12);
    for (const t of COSMETIC_TYPES) expect(COSMETIC_TYPE_DATA[t].type).toBe(t);
  });

  it('keeps every budget ordered target <= warn <= max and variant names unique', () => {
    for (const t of COSMETIC_TYPES) {
      const spec = COSMETIC_TYPE_DATA[t];
      const all = [...spec.variants, ...(spec.stickerVariants ?? [])];
      for (const v of all) {
        expect(v.budget.targetBytes, `${t}.${v.name}`).toBeLessThanOrEqual(v.budget.warnBytes);
        expect(v.budget.warnBytes, `${t}.${v.name}`).toBeLessThanOrEqual(v.budget.maxBytes);
        expect(v.use.length, `${t}.${v.name} has a use`).toBeGreaterThan(0);
        if (v.extract) {
          expect(v.extract.left + v.extract.width).toBeLessThanOrEqual(spec.master.width);
          expect(v.extract.top + v.extract.height).toBeLessThanOrEqual(spec.master.height);
        }
      }
      expect(new Set(spec.variants.map((v) => v.name)).size).toBe(spec.variants.length);
      expect(
        spec.variants.some((v) => v.use.includes('list')),
        `${t} has a list variant`,
      ).toBe(true);
      expect(
        spec.variants.some((v) => v.use.includes('detail')),
        `${t} has a detail variant`,
      ).toBe(true);
    }
  });

  it('matches the file sizes the art pipeline produced (art/manifest.json)', () => {
    const manifest = JSON.parse(readFileSync(join(repo, 'art/manifest.json'), 'utf8')) as {
      items: { type: string; files: Record<string, { width: number; height: number }> }[];
    };
    let compared = 0;
    for (const item of manifest.items) {
      if (!(COSMETIC_TYPES as readonly string[]).includes(item.type)) continue;
      const spec = COSMETIC_TYPE_DATA[item.type as (typeof COSMETIC_TYPES)[number]];
      for (const v of spec.variants) {
        const f = item.files[v.name];
        expect(f, `${item.type} ${v.name}`).toBeDefined();
        expect([f?.width, f?.height], `${item.type} ${v.name}`).toEqual([v.width, v.height]);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(200);
  });

  it('accepts the defaults and rejects bad render parameters', () => {
    for (const t of COSMETIC_TYPES) expect(resolveRender(t, undefined).ok, t).toBe(true);
    expect(resolveRender('frame', { holeRadiusRatio: 0.8 }).ok).toBe(false);
    expect(resolveRender('frame', { holeRadiusRatio: 0.4, extra: 1 }).ok).toBe(false);
    expect(
      resolveRender('nameplate', {
        nineSlice: { ...(COSMETIC_RENDER_DEFAULTS.nameplate.nineSlice as object), nameColour: 'red' },
      }).ok,
    ).toBe(false);
    expect(resolveRender('battle_background', { quietBandY: { from: 0.7, to: 0.3 } }).ok).toBe(false);
    expect(resolveRender('avatar', [1]).ok).toBe(false);
    const ok = resolveRender('frame', { holeRadiusRatio: 0.4 });
    expect(ok).toEqual({ ok: true, render: { holeRadiusRatio: 0.4 } });
  });

  it('picks variants per payload use', () => {
    expect(variantsFor('avatar', ['list'])).toEqual(['icon', 'thumb']);
    expect(variantsFor('nameplate', ['equipped'])).toEqual(['slice_left', 'slice_mid', 'slice_right', 'full']);
    expect(variantsFor('title', ['detail'])).toEqual(['icon']);
    // the app plays a worn effect only when it has the sheet and the still
    for (const type of ['answer_effect', 'victory_animation'] as const)
      expect(variantsFor(type, ['equipped']).sort()).toEqual(['sprite', 'static']);
  });

  it('resolves sticker files and unknown variants', () => {
    expect(variantSpec('emote_pack', 'sticker_wave_thumb')?.width).toBe(128);
    expect(variantSpec('emote_pack', 'sticker_wave_huge')).toBeNull();
    expect(variantSpec('avatar', 'sticker_wave_thumb')).toBeNull();
    expect(variantSpec('avatar', 'nope')).toBeNull();
  });

  it('validates the editable budgets against the hard limits', () => {
    const defaults = defaultCosmeticBudgets();
    expect(cosmeticBudgetProblems(defaults)).toEqual([]);
    expect(cosmeticBudgetProblems({ avatar: { icon: { targetBytes: 20_000, warnBytes: 10_000 } } })).toHaveLength(1);
    expect(cosmeticBudgetProblems({ avatar: { icon: { targetBytes: 1, warnBytes: 30_001 } } })).toHaveLength(1);
    expect(cosmeticBudgetProblems({ avatar: { huge: { targetBytes: 1, warnBytes: 2 } } })).toHaveLength(1);
    expect(cosmeticBudgetProblems({ dragon: {} })).toHaveLength(1);
    expect(variantBudget('avatar', 'icon', { avatar: { icon: { targetBytes: 1, warnBytes: 2 } } })).toEqual({
      targetBytes: 1,
      warnBytes: 2,
      maxBytes: 30_000,
    });
    expect(variantBudget('avatar', 'icon')?.warnBytes).toBe(12_000);
  });

  it('accepts only the cosmetic CDN host', () => {
    expect(isAllowedCosmeticCdn(COSMETIC_DEFAULT_CDN)).toBe(true);
    expect(isAllowedCosmeticCdn('https://quizman-cdn.codegi.org/')).toBe(true);
    for (const bad of [
      'http://quizman-cdn.codegi.org',
      'https://evil.example',
      'https://quizman-cdn.codegi.org.evil.example',
      'https://quizman-cdn.codegi.org/path',
      'https://user@quizman-cdn.codegi.org',
      'https://quizman-cdn.codegi.org:8443',
      'not a url',
    ])
      expect(isAllowedCosmeticCdn(bad), bad).toBe(false);
  });
});

describe('registry copies', () => {
  it('the CMS hook copy equals the shared data', async () => {
    const cms = (await import(join(repo, 'infra/directus/extensions/ka-publish/src/cosmetic-registry.js'))) as Record<
      string,
      unknown
    >;
    const shared = await import('./registry-data');
    for (const key of [
      'COSMETIC_TYPES',
      'COSMETIC_TYPE_DATA',
      'COSMETIC_RENDER_DEFAULTS',
      'COSMETIC_CDN_HOSTS',
      'COSMETIC_DEFAULT_CDN',
    ])
      expect(cms[key], key).toEqual((shared as Record<string, unknown>)[key]);
  });
});
