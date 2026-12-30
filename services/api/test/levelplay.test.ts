import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { authenticateLevelPlay, readLevelPlay } from '../src/services/levelplay';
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
