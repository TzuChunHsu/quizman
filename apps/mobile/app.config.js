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
  const android = process.env.ADMOB_ANDROID_APP_ID;
  const ios = process.env.ADMOB_IOS_APP_ID;
  const valid = (id) => /^ca-app-pub-\d{16}~\d{10}$/.test(id ?? '') && !id.includes('3940256099942544');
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
    ],
    extra: {
      ...config.extra,
      adPublisher: {
        ios: valid(ios) ? ios.split('~')[0] : null,
        android: valid(android) ? android.split('~')[0] : null,
      },
    },
  };
};
