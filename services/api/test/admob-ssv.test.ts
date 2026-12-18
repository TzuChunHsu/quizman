import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  ADMOB_SETUP_MARKER,
  admobKeys,
  isAdmobSetupProbe,
  parseSignedAdmobQuery,
  verifyAdmobSsv,
} from '../src/services/ads';

const key = () =>
  generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem',
    },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
const first = key();
const next = key();
const start = 1_800_000_000_000;

function signedQuery(message: string, signingKey: string, keyId: number) {
  return `?${message}&signature=${sign('sha256', Buffer.from(message), signingKey).toString('base64url')}&key_id=${keyId}`;
}

describe('AdMob signed callback parsing', () => {
  it('authenticates the exact signed bytes including URL escaping', async () => {
    const message = 'ad_unit=1234567890&custom_data=encoded%2Bvalue&transaction_id=tx1';
    const query = signedQuery(message, first.privateKey, 42);
    const keys = [{ keyId: 42, pem: first.publicKey }];
    expect(parseSignedAdmobQuery(query)?.keyId).toBe(42);
    await expect(verifyAdmobSsv(query, keys)).resolves.toMatchObject({ custom_data: 'encoded+value' });
    await expect(verifyAdmobSsv(query.replace('%2B', '%2b'), keys)).resolves.toBeNull();
    await expect(verifyAdmobSsv(query + '&custom_data=extra', keys)).resolves.toBeNull();
  });

  it('recognizes a signed setup marker and rejects duplicate signed fields', async () => {
    const message = `ad_unit=1234567890&custom_data=${ADMOB_SETUP_MARKER}`;
    const keys = [{ keyId: 42, pem: first.publicKey }];
    await expect(verifyAdmobSsv(signedQuery(message, first.privateKey, 42), keys)).resolves.toMatchObject({
      custom_data: ADMOB_SETUP_MARKER,
    });
    await expect(
      verifyAdmobSsv(signedQuery(message + '&ad_unit=9876543210', first.privateKey, 42), keys),
    ).resolves.toBeNull();
  });

  it('accepts the signed dashboard fixture only for setup and keeps unknown units blocked', async () => {
    const message = `ad_unit=1234567890&custom_data=${ADMOB_SETUP_MARKER}&transaction_id=123456789`;
    const query = signedQuery(message, first.privateKey, 42);
    const keys = [{ keyId: 42, pem: first.publicKey }];
    const params = await verifyAdmobSsv(query, keys);
    if (!params) throw new Error('expected signed fixture');
    const units = { shopFreeCoins: ['9144324743'] };
    expect(isAdmobSetupProbe(params, units)).toBe(true);
    expect(isAdmobSetupProbe({ ...params, custom_data: 'session' }, units)).toBe(false);
    expect(isAdmobSetupProbe({ ...params, ad_unit: '9144324743' }, units)).toBe(true);
    expect(() => isAdmobSetupProbe({ ...params, ad_unit: '9999999999' }, units)).toThrow();
    expect(() => isAdmobSetupProbe({ ...params, transaction_id: 'other' }, units)).toThrow();
    await expect(verifyAdmobSsv(query.replace('1234567890', '9999999999'), keys)).resolves.toBeNull();
  });

  it('coalesces key refreshes and discovers rotation while the current key is cached', async () => {
    const fetchKeys = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ keys: [{ keyId: 42, pem: first.publicKey }] }))
      .mockResolvedValueOnce(Response.json({ keys: [{ keyId: 43, pem: next.publicKey }] }));
    await expect(
      Promise.all([admobKeys(fetchKeys, start, 42), admobKeys(fetchKeys, start + 1, 42)]),
    ).resolves.toHaveLength(2);
    expect(fetchKeys).toHaveBeenCalledTimes(1);
    await expect(admobKeys(fetchKeys, start + 1000, 999)).resolves.toEqual([{ keyId: 42, pem: first.publicKey }]);
    const keys = await admobKeys(fetchKeys, start + 60_000, 43);
    await expect(verifyAdmobSsv(signedQuery('ad_unit=1234567890', next.privateKey, 43), keys)).resolves.toMatchObject({
      ad_unit: '1234567890',
    });
    expect(fetchKeys).toHaveBeenCalledTimes(2);
  });
});
