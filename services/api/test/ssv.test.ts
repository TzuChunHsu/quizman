import { generateKeyPairSync, sign } from 'node:crypto';
import { it, expect } from 'vitest';
import { verifyAdmobSsv } from '../src/services/ads';
import { parseAdUnits } from '../src/env';

it('verifies signed bytes and rejects tampering, duplicates and unsigned fields', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const keys = [{ keyId: 123, pem: publicKey.export({ type: 'spki', format: 'pem' }).toString() }];
  function query(msg: string) {
    return msg + '&signature=' + sign('sha256', Buffer.from(msg), privateKey).toString('base64url') + '&key_id=123';
  }
  for (let i = 0; i < 16; i++) {
    const msg = 'ad_unit=1234567890&custom_data=abc%2Ddef&transaction_id=' + i;
    const q = query(msg);
    expect(await verifyAdmobSsv(q, keys)).toMatchObject({ custom_data: 'abc-def', transaction_id: String(i) });
    expect(await verifyAdmobSsv(q.replace('abc', 'aaa'), keys)).toBeNull();
    expect(await verifyAdmobSsv(q + '&custom_data=xyz', keys)).toBeNull();
    expect(await verifyAdmobSsv(query(msg + '&custom_data=xyz'), keys)).toBeNull();
  }
});
it('requires a unique allowed ad unit per placement', () => {
  expect(parseAdUnits()).toEqual({});
  expect(parseAdUnits('{"shopFreeCoins":["1234567890"]}')).toEqual({ shopFreeCoins: ['1234567890'] });
  expect(() => parseAdUnits('{"reviveClassic":["1234567890"],"shopFreeCoins":["1234567890"]}')).toThrow();
});
