import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compare, pinnedFromSource } from './verify-root-online.mjs';

const pinned = pinnedFromSource(
  readFileSync(new URL('../../services/api/src/services/apple/roots.ts', import.meta.url), 'utf8'),
);

test('reads the pin from roots.ts and accepts the identical certificate', () => {
  assert.equal(pinned.sha, '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179');
  assert.deepEqual(compare(pinned, Buffer.from(pinned.der)).problems, []);
});

test('a different certificate fails', () => {
  const other = Buffer.from(pinned.der);
  other[other.length - 3] ^= 1;
  assert.ok(compare(pinned, other).problems.length >= 2);
});
