import { describe, expect, it } from 'vitest';
import {
  LAUNCH_HOME_THEMES,
  compareSemver,
  isThemeCompatible,
  pickLocalizedVariant,
  resolveEligiblePools,
  validateThemeManifest,
} from './index';

describe('V5 ThemeManifest validation & 14 launch themes (B01–B03, C01)', () => {
  it('defines all 14 launch themes with only Classic Light and Minimal Dark published', () => {
    expect(LAUNCH_HOME_THEMES).toHaveLength(14);
    const published = LAUNCH_HOME_THEMES.filter((t) => t.publishStatus === 'PUBLISHED').map((t) => t.themeId);
    expect(published.sort()).toEqual(['classic-light', 'minimal-dark']);
    for (const theme of LAUNCH_HOME_THEMES) {
      const res = validateThemeManifest(theme.manifest);
      expect(res.ok).toBe(true);
    }
  });

  it('rejects executable JS/HTML payloads in remote ThemeManifest (C01 security)', () => {
    const base = structuredClone(LAUNCH_HOME_THEMES[0]!.manifest);
    const malicious = {
      ...base,
      asset_references: { ...base.asset_references, background: 'javascript:alert(1)' },
    };
    const res = validateThemeManifest(malicious);
    expect(res.ok).toBe(false);

    const scriptToken = {
      ...base,
      component_tokens: { ...base.component_tokens, typographyDisplay: '<script>evil()</script>' },
    };
    expect(validateThemeManifest(scriptToken).ok).toBe(false);
  });

  it('enforces 3 MB static and 10 MB dynamic asset budgets (C02)', () => {
    const staticTheme = structuredClone(LAUNCH_HOME_THEMES[0]!.manifest);
    const hash = 'a'.repeat(64);
    staticTheme.asset_hashes = { bg: hash };
    staticTheme.asset_sizes = { bg: 4 * 1024 * 1024 }; // 4 MB > 3 MB static budget
    expect(validateThemeManifest(staticTheme).ok).toBe(false);

    const dynamicTheme = structuredClone(LAUNCH_HOME_THEMES.find((t) => t.isDynamic)!.manifest);
    dynamicTheme.asset_hashes = { bg: hash };
    dynamicTheme.asset_sizes = { bg: 8 * 1024 * 1024 }; // 8 MB <= 10 MB dynamic budget
    expect(validateThemeManifest(dynamicTheme).ok).toBe(true);
  });

  it('checks semver min_app_version compatibility accurately', () => {
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('0.9.5', '1.0.0')).toBe(-1);
    const m = { ...LAUNCH_HOME_THEMES[0]!.manifest, min_app_version: '2.1.0' };
    expect(isThemeCompatible(m, '2.0.9')).toBe(false);
    expect(isThemeCompatible(m, '2.1.0')).toBe(true);
  });
});

describe('V5 Internationalization & TW/HK/MO pool separation (H01–H02)', () => {
  it('separates local pools for TW, HK, and MO while using shared pools for cross-region Ranked', () => {
    expect(resolveEligiblePools(['TW'], 'CLASSIC')).toEqual(['TW_LOCAL', 'ZH_COMMON']);
    expect(resolveEligiblePools(['HK'], 'TOPIC')).toEqual(['HK_LOCAL', 'ZH_COMMON']);
    expect(resolveEligiblePools(['MO'], 'CLASSIC')).toEqual(['MO_LOCAL', 'ZH_COMMON']);
    // Cross-region Ranked between TW and HK excludes both TW_LOCAL and HK_LOCAL for fairness
    expect(resolveEligiblePools(['TW', 'HK'], 'RANKED_LOCAL')).toEqual(['ZH_COMMON']);
    expect(resolveEligiblePools(['TW', 'HK', 'MO'], 'RANKED_CROSS_REGION')).toEqual(['ZH_COMMON']);
  });

  it('picks localized variant for the same Fact Family without duplicating knowledge points', () => {
    const variants = [
      {
        factFamilyId: 'fam-1',
        locale: 'zh-TW' as const,
        market: 'TW' as const,
        pool: 'TW_LOCAL' as const,
        stem: '台灣版本',
        regionalAliases: ['番茄'],
      },
      {
        factFamilyId: 'fam-1',
        locale: 'zh-HK' as const,
        market: 'HK' as const,
        pool: 'HK_LOCAL' as const,
        stem: '香港版本',
        regionalAliases: ['蕃茄'],
      },
    ];
    expect(pickLocalizedVariant(variants, 'zh-HK', 'HK')?.stem).toBe('香港版本');
    expect(pickLocalizedVariant(variants, 'zh-MO', 'MO')?.locale.startsWith('zh-')).toBe(true);
  });
});
