import { describe, expect, it } from 'vitest';
import * as shared from '../../../../packages/shared/src/cosmetics/registry-data';
import * as app from './cosmetic-registry';

describe('app cosmetic registry copy', () => {
  it('equals the server registry data', () => {
    expect(app.COSMETIC_TYPES).toEqual(shared.COSMETIC_TYPES);
    expect(app.COSMETIC_TYPE_DATA).toEqual(shared.COSMETIC_TYPE_DATA);
    expect(app.COSMETIC_RENDER_DEFAULTS).toEqual(shared.COSMETIC_RENDER_DEFAULTS);
    expect(app.COSMETIC_CDN_HOSTS).toEqual(shared.COSMETIC_CDN_HOSTS);
    expect(app.COSMETIC_DEFAULT_CDN).toBe(shared.COSMETIC_DEFAULT_CDN);
  });
});
