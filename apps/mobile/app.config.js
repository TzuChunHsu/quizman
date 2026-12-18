const registeredAdMob = require('./admob-public.json');

function requireField(name, valid) {
  const value = process.env[name];
  if (!value || !valid(value)) throw new Error('Missing or invalid store build setting: ' + name);
  return value;
}

function publicHost(host) {
  return (
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
    !/(^|\.)(localhost|local|internal|invalid|example|test|example\.(com|net|org))$/.test(host)
  );
}

function checkRelease() {
  for (const name of ['API', 'SUPABASE', 'PRIVACY', 'TERMS']) {
    requireField('EXPO_PUBLIC_' + name + '_URL', (value) => {
      try {
        const url = new URL(value);
        return (
          url.protocol === 'https:' &&
          publicHost(url.hostname) &&
          !url.username &&
          !url.password &&
          (name === 'PRIVACY' || name === 'TERMS' || value === url.origin || value === url.origin + '/')
        );
      } catch {
        return false;
      }
    });
  }
  if (!process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY) {
    requireField('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', (value) => /^sb_publishable_[\w-]+$/.test(value));
  }
  if (process.env.EXPO_PUBLIC_LOCAL_LOGIN === '1') throw new Error('Disable local login for store builds');
}

function validateKeys() {
  if (process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
    requireField('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', (value) => /^sb_publishable_[\w-]+$/.test(value));
  if (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY)
    requireField('EXPO_PUBLIC_SUPABASE_ANON_KEY', (value) => {
      try {
        const parts = value.split('.');
        return parts.length === 3 && JSON.parse(Buffer.from(parts[1], 'base64url').toString()).role === 'anon';
      } catch {
        return false;
      }
    });
}

// Native app IDs must exist even in builds with ads disabled. Google sample IDs
// are placeholders only. An unconfigured build cannot request an ad.
module.exports = ({ config }) => {
  validateKeys();
  const store = process.env.EAS_BUILD_PROFILE === 'production' || process.env.QUIZMAN_STORE_BUILD === '1';
  if (store) checkRelease();
  const setting = (name, valid, fallback) => (store || process.env[name] ? requireField(name, valid) : fallback);
  const bundleIdentifier = setting(
    'IOS_BUNDLE_ID',
    (id) => !/^com\.example\./i.test(id) && /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(id),
    config.ios.bundleIdentifier,
  );
  const androidPackage = setting(
    'ANDROID_PACKAGE',
    (id) => !/^com\.example\./i.test(id) && /^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)+$/.test(id),
    config.android.package,
  );
  const host = setting('INVITE_HOST', publicHost, null);
  const adMode = process.env.QUIZMAN_ADMOB_MODE ?? 'off';
  if (!['off', 'registered-test', 'live'].includes(adMode)) throw new Error('Invalid QUIZMAN_ADMOB_MODE');
  if (adMode === 'live' && !store) throw new Error('Live AdMob requests require a store build');
  if (adMode === 'registered-test' && store) throw new Error('Test AdMob configuration is only for internal builds');
  const testDeviceIds = (process.env.ADMOB_TEST_DEVICE_IDS ?? '')
    .split(',')
    .map((id) => id.trim().toUpperCase())
    .filter(Boolean);
  if (adMode === 'registered-test' && testDeviceIds.some((id) => !/^(?:EMULATOR|[A-F0-9]{32})$/.test(id)))
    throw new Error('Invalid AdMob test device identifier');
  const android = process.env.ADMOB_ANDROID_APP_ID ?? registeredAdMob.android.appId;
  const ios = process.env.ADMOB_IOS_APP_ID ?? registeredAdMob.ios.appId;
  const adEnabled = adMode === 'live' || (adMode === 'registered-test' && testDeviceIds.length > 0);
  const valid = (id) => /^ca-app-pub-\d{16}~\d{10}$/.test(id ?? '') && !id.includes('3940256099942544');
  // A live build must not silently ship the SDK sample app or unusable placement IDs.
  if (adMode === 'live') {
    for (const [platform, appId, raw] of [
      ['ios', ios, process.env.EXPO_PUBLIC_ADMOB_IOS_UNITS],
      ['android', android, process.env.EXPO_PUBLIC_ADMOB_ANDROID_UNITS],
    ]) {
      const invalid = () => new Error('Invalid live AdMob settings for ' + platform);
      if (!valid(appId)) throw invalid();
      let units;
      try {
        units = raw == null ? registeredAdMob[platform].units : JSON.parse(raw);
      } catch {
        throw invalid();
      }
      const publisher = appId.split('~')[0];
      if (
        !units ||
        typeof units !== 'object' ||
        Array.isArray(units) ||
        !Object.keys(units).length ||
        new Set(Object.values(units)).size !== Object.keys(units).length ||
        Object.entries(units).some(
          ([key, value]) =>
            !Object.hasOwn(registeredAdMob[platform].units, key) ||
            typeof value !== 'string' ||
            !value.startsWith(publisher + '/') ||
            !/^ca-app-pub-\d{16}\/\d{10}$/.test(value),
        )
      )
        throw invalid();
    }
  }
  // IAP-05 (ADR 0032): StoreKit through expo-iap is linked only in the dedicated native-iap TestFlight profile. Every
  // other build, production included, keeps RevenueCat as the only StoreKit client (package.json autolinking exclude).
  const nativeIap = process.env.QUIZMAN_NATIVE_IAP === '1';
  if (process.env.QUIZMAN_NATIVE_IAP && !nativeIap) throw new Error('Invalid QUIZMAN_NATIVE_IAP');
  if (nativeIap && process.env.EAS_BUILD_PROFILE !== 'native-iap')
    throw new Error('Native StoreKit purchases are only built by the native-iap profile');
  return {
    ...config,
    ios: {
      ...config.ios,
      bundleIdentifier,
      ...(host && { associatedDomains: ['applinks:' + host] }),
    },
    android: {
      ...config.android,
      package: androidPackage,
      ...(host && {
        intentFilters: config.android.intentFilters.map((filter) => ({
          ...filter,
          data: filter.data.map((item) => (item.host === 'invite.example.com' ? { ...item, host } : item)),
        })),
      }),
    },
    plugins: [
      ...config.plugins,
      [
        'react-native-google-mobile-ads',
        {
          androidAppId: valid(android) ? android : 'ca-app-pub-3940256099942544~3347511713',
          iosAppId: valid(ios) ? ios : 'ca-app-pub-3940256099942544~1458002511',
          delayAppMeasurementInit: true,
        },
      ],
      ...(nativeIap ? ['expo-iap'] : []),
    ],
    extra: {
      ...config.extra,
      admobMode: adMode,
      nativeIap,
      // friend code links (https://<host>/f/CODE, ADR 0033); null in builds without an invitation domain
      inviteHost: host ?? null,
      admobTestDeviceIds: adMode === 'registered-test' ? testDeviceIds : [],
      adPublisher: {
        ios: adEnabled && valid(ios) ? ios.split('~')[0] : null,
        android: adEnabled && valid(android) ? android.split('~')[0] : null,
      },
    },
  };
};
