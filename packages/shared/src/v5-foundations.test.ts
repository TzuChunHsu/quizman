import { describe, expect, it } from 'vitest';
import {
  LAUNCH_HOME_THEMES,
  compareSemver,
  isThemeCompatible,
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
