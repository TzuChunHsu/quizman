import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { nativeIapPackage } from './native-iap-linking.mjs';

const committed = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const nativeEnv = { QUIZMAN_NATIVE_IAP: '1', EAS_BUILD_PROFILE: 'native-iap', EAS_BUILD_PLATFORM: 'ios' };

test('the committed package.json keeps expo-iap out of every build', () => {
  assert.deepEqual(committed.expo.autolinking.exclude, ['expo-iap']);
  assert.equal(committed.dependencies['expo-iap'], '6.7.3');
  assert.equal(committed.scripts['eas-build-pre-install'], 'node scripts/native-iap-linking.mjs');
});

test('without the opt-in nothing changes', () => {
  assert.equal(nativeIapPackage(committed, {}), null);
  assert.equal(nativeIapPackage(committed, { EAS_BUILD_PROFILE: 'production', EAS_BUILD_PLATFORM: 'ios' }), null);
});

test('only the native-iap profile on iOS links expo-iap, and only the exclusion changes', () => {
  const next = nativeIapPackage(committed, nativeEnv);
  assert.equal(next.expo.autolinking.exclude, undefined);
  assert.deepEqual(next.dependencies, committed.dependencies);
  assert.deepEqual(committed.expo.autolinking.exclude, ['expo-iap'], 'input is not mutated');
  const other = { ...committed, expo: { autolinking: { exclude: ['expo-iap', 'other'] } } };
  assert.deepEqual(nativeIapPackage(other, nativeEnv).expo.autolinking.exclude, ['other']);
});

test('any other request for native StoreKit fails the build', () => {
  for (const env of [
    { ...nativeEnv, EAS_BUILD_PROFILE: 'production' },
    { ...nativeEnv, EAS_BUILD_PROFILE: 'closed-test' },
    { ...nativeEnv, EAS_BUILD_PLATFORM: 'android' },
    { ...nativeEnv, QUIZMAN_NATIVE_IAP: 'true' },
  ])
    assert.throws(() => nativeIapPackage(committed, env));
  assert.throws(() => nativeIapPackage({ ...committed, expo: {} }, nativeEnv), /no longer excludes/);
});
