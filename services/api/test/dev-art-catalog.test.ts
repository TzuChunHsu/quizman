/**
 * The local seed's art catalogue (src/dev/art-catalog.ts): every generated shop cosmetic passes the release validator,
 * so a local stack shows the whole art build, and asset ids follow the registry's `<type>-` rule.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devAssetId, loadDevArtCatalog } from '../src/dev/art-catalog';

const repo = join(__dirname, '../../..');

describe('local art catalogue', () => {
  it('maps hyphenated art ids to registry asset ids', () => {
    expect(devAssetId('answer_effect', 'answer-effect-ring-bloom')).toBe('answer_effect-ring-bloom');
    expect(devAssetId('avatar', 'avatar-corgi-classic')).toBe('avatar-corgi-classic');
  });

  it('turns every shop cosmetic of the art build into a valid release item with files on disk', () => {
    const art = loadDevArtCatalog(repo, Date.parse('2026-12-19T00:00:00Z'));
    expect(art.skipped).toEqual([]);
    expect(art.shopItems.length).toBeGreaterThan(50);
    expect(art.shopItems.filter((s) => s.isDefault).map((s) => s.itemId)).toEqual(['avatar-corgi-classic']);
    expect(art.topicCovers.length).toBeGreaterThan(0);
    for (const path of art.files.values()) expect(existsSync(join(repo, path)), path).toBe(true);
  });
});
