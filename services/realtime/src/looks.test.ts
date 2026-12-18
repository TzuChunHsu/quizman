import { describe, expect, it } from 'vitest';
import { headerLooks } from './looks';

describe('headerLooks', () => {
  it('reads the forwarded looks and ignores anything malformed', () => {
    const looks = { frame: 'frame-a', title: 'title-b' };
    expect(headerLooks(encodeURIComponent(JSON.stringify(looks)))).toEqual(looks);
    expect(headerLooks(null)).toBeUndefined();
    expect(headerLooks('%E0%A4%A')).toBeUndefined();
    expect(headerLooks(encodeURIComponent('{not json'))).toBeUndefined();
    expect(headerLooks(encodeURIComponent(JSON.stringify({ hat: 'x' })))).toBeUndefined();
  });
});
