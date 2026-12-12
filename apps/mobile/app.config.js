// Native app IDs must exist even in builds with ads disabled. Google sample IDs
// are placeholders only. An unconfigured build cannot request an ad.
module.exports = ({ config }) => {
  const android = process.env.ADMOB_ANDROID_APP_ID;
  const ios = process.env.ADMOB_IOS_APP_ID;
  const valid = (id) => /^ca-app-pub-\d{16}~\d{10}$/.test(id ?? '') && !id.includes('3940256099942544');
  return {
    ...config,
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
