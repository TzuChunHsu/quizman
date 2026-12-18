// IAP-05 (ADR 0032): expo-iap is excluded from autolinking in package.json, so no build links a second StoreKit client
// beside RevenueCat. EAS runs this before installing dependencies; only the native-iap profile on iOS removes the
// exclusion, for Sandbox and TestFlight acceptance (IAP-08). Any other profile asking for native StoreKit fails.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const NATIVE_IAP_PACKAGE = 'expo-iap';

/** Returns the package.json to build with, or null when it stays as committed. Throws on an unsafe request. */
export function nativeIapPackage(pkg, env) {
  const wanted = env.QUIZMAN_NATIVE_IAP;
  if (wanted === undefined || wanted === '') return null;
  if (wanted !== '1') throw new Error('Invalid QUIZMAN_NATIVE_IAP');
  if (env.EAS_BUILD_PROFILE !== 'native-iap')
    throw new Error('Native StoreKit purchases are only built by the native-iap profile');
  if (env.EAS_BUILD_PLATFORM !== 'ios') throw new Error('Native StoreKit purchases are iOS only');
  const exclude = pkg.expo?.autolinking?.exclude;
  if (!Array.isArray(exclude) || !exclude.includes(NATIVE_IAP_PACKAGE))
    throw new Error('package.json no longer excludes expo-iap from autolinking');
  const rest = exclude.filter((name) => name !== NATIVE_IAP_PACKAGE);
  const autolinking = { ...pkg.expo.autolinking };
  if (rest.length) autolinking.exclude = rest;
  else delete autolinking.exclude;
  return { ...pkg, expo: { ...pkg.expo, autolinking } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = new URL('../package.json', import.meta.url);
  const next = nativeIapPackage(JSON.parse(readFileSync(path, 'utf8')), process.env);
  if (next) {
    writeFileSync(path, JSON.stringify(next, null, 2) + '\n');
    console.log('native-iap: expo-iap is linked for this build');
  }
}
