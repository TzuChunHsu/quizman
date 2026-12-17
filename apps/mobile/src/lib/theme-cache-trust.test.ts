import { describe, expect, it, vi } from 'vitest';
import { ThemeAssetCache, validateThemeAssetUrl } from './theme-cache';

describe('theme asset trust boundary', () => {
  const origin = 'https://cdn.quizman.app';
  it('requires an explicit origin and rejects credential and encoded traversal URLs', () => {
    expect(() => validateThemeAssetUrl(`${origin}/a.webp`, [])).toThrow(/origin/);
    expect(() => validateThemeAssetUrl('https://alice:p@cdn.quizman.app/a.webp', [origin])).toThrow();
    expect(() => validateThemeAssetUrl(`${origin}/a/%2e%2e/b.webp`, [origin])).toThrow();
  });

  it('does not accept another MIME in the supported set for a manifest-declared image', async () => {
    const bytes = new Uint8Array([1, 2]);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const expectedHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    const fetcher = vi.fn(async () => ({ bytes, contentType: 'application/json' }));
    const cache = new ThemeAssetCache();
    await expect(
      cache.downloadAndVerifyAsset({
        allowedOrigins: [origin],
        url: `${origin}/a.webp`,
        expectedHash,
        expectedBytes: 2,
        mimeType: 'image/webp',
        themeId: 'test',
        fetcher,
      }),
    ).rejects.toThrow(/MIME/);
    expect(cache.has(expectedHash)).toBe(false);
  });
});
