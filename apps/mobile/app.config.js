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
  const mode = process.env.QUIZMAN_LEVELPLAY_MODE ?? 'off';
  if (!['off', 'registered-test', 'live'].includes(mode)) throw new Error('Invalid LevelPlay mode');
  const network = (platform) => {
    const id = (value) => /^[A-Za-z0-9]{5,64}$/.test(value);
    return {
      appKey: requireField('LEVELPLAY_' + platform + '_APP_KEY', id),
      unit: requireField('LEVELPLAY_' + platform + '_UNIT', id),
    };
  };
  const adMode = process.env.QUIZMAN_ADMOB_MODE ?? 'off';
  if (!['off', 'registered-test', 'live'].includes(adMode)) throw new Error('Invalid QUIZMAN_ADMOB_MODE');
  if (adMode === 'live' && !store) throw new Error('Live AdMob requests require a store build');
  if (adMode === 'registered-test' && store) throw new Error('Test AdMob configuration is only for internal builds');
  let levelplay = null;
  if (mode !== 'off') {
    if (adMode !== 'off') throw new Error('Only one rewarded ad provider per build');
    if ((mode === 'live') !== store) throw new Error('LevelPlay mode does not match build');
    if (!store && process.env.LEVELPLAY_TEST_DEVICES_CONFIRMED !== '1')
      throw new Error('Register LevelPlay test devices first');
    levelplay = { ios: network('IOS'), android: network('ANDROID') };
    if (levelplay.ios.appKey === levelplay.android.appKey) throw new Error('Separate LevelPlay apps required');
  }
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
  // each phone system gets notifications only once its credentials exist (docs/PUSH_NOTIFICATIONS.md)
  const push = { ios: process.env.QUIZMAN_IOS_PUSH === '1', android: !!process.env.GOOGLE_SERVICES_JSON };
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
      // Firebase client file for push (ADR 0049): an EAS file variable, never in the repository
      ...(push.android && { googleServicesFile: process.env.GOOGLE_SERVICES_JSON }),
      ...(host && {
        intentFilters: config.android.intentFilters.map((filter) => ({
          ...filter,
          data: filter.data.map((item) => (item.host === 'invite.example.com' ? { ...item, host } : item)),
        })),
      }),
    },
    plugins: [
      // first in the list, so it has the last word on the entitlements
      ...(push.ios ? [] : ['./plugins/without-ios-push']),
      ...config.plugins,
      [
        'react-native-google-mobile-ads',
        {
          androidAppId: valid(android) ? android : 'ca-app-pub-3940256099942544~3347511713',
          iosAppId: valid(ios) ? ios : 'ca-app-pub-3940256099942544~1458002511',
          delayAppMeasurementInit: true,
        },
      ],
      // Compile the real adapters in native CI without supplying keys or enabling ad requests.
      ...(levelplay || process.env.QUIZMAN_COMPILE_LEVELPLAY_ADAPTERS === '1' ? ['./plugins/with-levelplay'] : []),
      'expo-iap',
    ],
    extra: {
      ...config.extra,
      push,
      admobMode: adMode,
      levelplay,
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
