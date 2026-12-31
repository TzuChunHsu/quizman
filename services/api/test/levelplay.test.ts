import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { adAlias, authenticateLevelPlay, readLevelPlay, recordLevelPlay } from '../src/services/levelplay';
const app = { appKey: 'testapp', unit: 'testunit', privateKey: 'local-only-test-key' };
it('rejects incomplete, duplicate and malformed network configurations', () => {
  for (const raw of [undefined, '{', '[]', JSON.stringify([{ ...app, privateKey: '' }]), JSON.stringify([app, app])])
    expect(readLevelPlay(raw)).toEqual([]);
});
it('only acknowledges signed dashboard probes and rejects tampered or ambiguous receipts', () => {
  const uid = '0'.repeat(32);
  const ts = '1796920000';
  const event = 'testEvent';
  const amount = '1';
  const signature = createHash('md5')
    .update(ts + event + uid + amount + app.privateKey)
    .digest('hex');
  const fields = { uid, timestamp: ts, event, amount, signature, app: app.appKey };
  expect(authenticateLevelPlay(new URLSearchParams(fields), [app])).toEqual({ probe: true, event });
  const variants: Record<string, string>[] = [
    { signature: '0'.repeat(32) },
    { uid: 'a'.repeat(32) },
    { app: 'unknown' },
    { dynamicUserId: 'bad' },
    { amount: '2' },
  ];
  for (const change of variants)
    expect(() => authenticateLevelPlay(new URLSearchParams({ ...fields, ...change }), [app])).toThrow(
      'invalid LevelPlay',
    );
});

function signedReceipt(timestamp: string, uid = '0'.repeat(32)) {
  const signature = createHash('md5')
    .update(timestamp + 'testEvent' + uid + '1' + app.privateKey)
    .digest('hex');
  return new URLSearchParams({
    timestamp,
    uid,
    signature,
    event: 'testEvent',
    amount: '1',
    app: app.appKey,
    placement: 'reviveClassic',
  });
}

it('accepts signed UTC minute probes and rejects tampered or invalid calendar dates', () => {
  const params = signedReceipt('202612311507');
  expect(authenticateLevelPlay(params, [app])).toEqual({ probe: true, event: 'testEvent' });
  params.set('timestamp', '202612311508');
  expect(() => authenticateLevelPlay(params, [app])).toThrow('invalid LevelPlay');
  for (const ts of ['202602291507', '202612312400', '202612311560', '20261231150'])
    expect(() => authenticateLevelPlay(signedReceipt(ts), [app])).toThrow('invalid LevelPlay');
});

it('matches the signed minute to a live session without accepting stale or duplicate rewards', async () => {
  const now = Date.parse('2026-12-31T15:07:45.620Z');
  const params = signedReceipt('202612311507', adAlias(app, 'user'));
  params.set('dynamicUserId', 'a'.repeat(32));
  const receipt = authenticateLevelPlay(params, [app]);
  if (receipt.probe) throw new Error('expected real receipt');
  expect(receipt.time).toBe(Date.parse('2026-12-31T15:07:00Z'));
  const row = {
    session_id: receipt.session,
    user_id: 'user',
    placement: 'reviveClassic',
    app_key: app.appKey,
    status: 'ISSUED',
    created_at: new Date(now - 5000),
    expires_at: new Date(now + 60000),
    provider_tx_id: '',
  };
  const tx = (async () => [row]) as unknown as Parameters<typeof recordLevelPlay>[0];
  await expect(recordLevelPlay(tx, { ...receipt, time: receipt.time - 60000 }, now)).rejects.toThrow('unmatched');
  await expect(recordLevelPlay(tx, receipt, now)).resolves.toBe('VERIFIED');
  row.status = 'CLAIMED';
  row.provider_tx_id = 'lp:testapp:testEvent';
  await expect(recordLevelPlay(tx, receipt, now)).resolves.toBe('ALREADY');
});
