import { describe, expect, it } from 'vitest';
import { cosmeticUrl, FRAME_OPENING } from './cosmetics.logic';

describe('Phase 2 cosmetic asset resolution', () => {
  const cdn = 'https://assets.codegi.org/cosmetics/package-1/';

  it('loads the small shelf derivative and can render the full nameplate', () => {
    expect(cosmeticUrl(cdn, 'nameplate', 'nameplate-classic-editorial')).toBe(
      'https://assets.codegi.org/cosmetics/package-1/nameplate/nameplate-classic-editorial.preview_short.webp',
    );
    expect(cosmeticUrl(cdn, 'nameplate', 'nameplate-classic-editorial', true)).toMatch(/\.full\.png$/);
    expect(cosmeticUrl(cdn, 'frame', 'frame-classic-silver')).toMatch(/\.thumb\.webp$/);
    expect(FRAME_OPENING / 2).toBe(0.390625);
  });

  it('rejects wrong-slot IDs, paths and nonpublic configurations', () => {
    expect(cosmeticUrl(cdn, 'frame', 'avatar-corgi-classic')).toBeNull();
    expect(cosmeticUrl(cdn, 'avatar', 'avatar-../../private')).toBeNull();
    expect(cosmeticUrl(undefined, 'avatar', 'avatar-corgi-classic')).toBeNull();
    expect(cosmeticUrl('http://assets.codegi.org', 'avatar', 'avatar-corgi-classic')).toBeNull();
    expect(cosmeticUrl(cdn + '?signed=1', 'avatar', 'avatar-corgi-classic')).toBeNull();
  });
});
