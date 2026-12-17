/**
 * Every file bundled with the app is listed in assets/BUNDLED_MANIFEST.json with its sha256 and origin (ASSET-12,
 * docs/COSMETIC_ASSETS.md §9), and every bundled default cosmetic sits in assets/cosmetics-default/.
 */
import { describe, expect, it } from 'vitest';
import { buildManifest } from '../../scripts/bundled-manifest.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLED_COSMETICS } from './cosmetics-bundled';

const manifestPath = join(__dirname, '..', '..', 'assets', 'BUNDLED_MANIFEST.json');

describe('BUNDLED_MANIFEST.json', () => {
  it('matches the bundled files byte for byte', () => {
    const stored = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(stored).toEqual(buildManifest());
  });

  it('keeps unlicensed source art out of the bundle', () => {
    const { files } = buildManifest() as { files: { path: string }[] };
    expect(files.some((f) => f.path.endsWith('quizman-icon-source.jpg'))).toBe(false);
  });

  it('lists no bundled cosmetic for an item that is not a free default (the table starts empty)', () => {
    const { files } = buildManifest() as { files: { path: string; origin: string }[] };
    const defaults = files.filter((f) => f.origin === 'cosmetics-default');
    expect(Object.keys(BUNDLED_COSMETICS).length).toBe(0);
    expect(defaults).toEqual([]);
  });
});
