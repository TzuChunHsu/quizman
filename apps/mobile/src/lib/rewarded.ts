import Constants from 'expo-constants';
import { Platform } from 'react-native';
import registeredAdMob from '../../admob-public.json';
import { type AdPlacement, unitFor } from './liveops.logic';

const pub = Constants.expoConfig?.extra?.adPublisher?.[Platform.OS];
const units =
  Platform.OS === 'ios'
    ? (process.env.EXPO_PUBLIC_ADMOB_IOS_UNITS ?? JSON.stringify(registeredAdMob.ios.units))
    : (process.env.EXPO_PUBLIC_ADMOB_ANDROID_UNITS ?? JSON.stringify(registeredAdMob.android.units));
export const rewardUnit = (p: AdPlacement) => unitFor(pub, units, p);
export const hasAdConfig = !!pub && !!units;
let active = false;
const testDeviceIdentifiers = Constants.expoConfig?.extra?.admobTestDeviceIds as string[] | undefined;

export async function prepareAdPrivacy() {
  if (!hasAdConfig) return;
  const { AdsConsent } = await import('react-native-google-mobile-ads');
  await AdsConsent.requestInfoUpdate({ testDeviceIdentifiers });
}
export async function privacyOptions() {
  const { AdsConsent, AdsConsentPrivacyOptionsRequirementStatus } = await import('react-native-google-mobile-ads');
  const info = await AdsConsent.requestInfoUpdate({ testDeviceIdentifiers });
  if (info.privacyOptionsRequirementStatus !== AdsConsentPrivacyOptionsRequirementStatus.REQUIRED) return false;
  await AdsConsent.showPrivacyOptionsForm();
  return true;
}

/** Called only for a player-initiated reward. Never treat a client event as verification. */
export async function playRewarded(placement: AdPlacement, session: string) {
  const unit = rewardUnit(placement);
  if (!unit || active) throw new Error('目前無法播放廣告');
  active = true;
  try {
    const {
      default: mobileAds,
      AdsConsent,
      RewardedAd,
      RewardedAdEventType,
      AdEventType,
    } = await import('react-native-google-mobile-ads');
    if (testDeviceIdentifiers?.length) await mobileAds().setRequestConfiguration({ testDeviceIdentifiers });
    const consent = await AdsConsent.gatherConsent({ testDeviceIdentifiers });
    if (!consent.canRequestAds) {
      const error = new Error('目前無法請求廣告');
      error.name = 'RewardedAdIncomplete';
      throw error;
    }
    await mobileAds().initialize();
    const ad = RewardedAd.createForAdRequest(unit, {
      requestNonPersonalizedAdsOnly: true,
      serverSideVerificationOptions: { customData: session },
    });
    await new Promise<void>((resolve, reject) => {
      let earned = false;
      const finish = (ok = false, definitive = false) => {
        clearTimeout(timer);
        ad.removeAllListeners();
        if (ok) resolve();
        else {
          const error = new Error(definitive ? '廣告未完成，沒有領取獎勵。' : '廣告播放中斷，稍後可確認獎勵。');
          if (definitive) error.name = 'RewardedAdIncomplete';
          reject(error);
        }
      };
      let shown = false;
      let timer = setTimeout(() => finish(false, true), 15000);
      ad.addAdEventListener(AdEventType.ERROR, () => finish(earned, !shown));
      ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
        shown = true;
        clearTimeout(timer);
        timer = setTimeout(() => finish(earned), 180000);
        void ad.show().catch(() => finish());
      });
      ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
      });
      ad.addAdEventListener(AdEventType.CLOSED, () => finish(earned, true));
      try {
        ad.load();
      } catch {
        finish(false, true);
      }
    });
  } finally {
    active = false;
  }
}
