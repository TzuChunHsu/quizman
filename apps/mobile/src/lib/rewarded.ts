import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { type AdPlacement, unitFor } from './liveops.logic';

const pub = Constants.expoConfig?.extra?.adPublisher?.[Platform.OS];
const units =
  Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_ADMOB_IOS_UNITS : process.env.EXPO_PUBLIC_ADMOB_ANDROID_UNITS;
export const rewardUnit = (p: AdPlacement) => unitFor(pub, units, p);
export const hasAdConfig = !!pub && !!units;
let active = false;
export async function privacyOptions() {
  const { AdsConsent, AdsConsentPrivacyOptionsRequirementStatus } = await import('react-native-google-mobile-ads');
  const info = await AdsConsent.requestInfoUpdate();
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
    const consent = await AdsConsent.gatherConsent();
    if (!consent.canRequestAds) throw new Error('目前無法請求廣告');
    await mobileAds().initialize();
    const ad = RewardedAd.createForAdRequest(unit, {
      requestNonPersonalizedAdsOnly: true,
      serverSideVerificationOptions: { customData: session },
    });
    await new Promise<void>((resolve, reject) => {
      let earned = false;
      const finish = (ok = false) => {
        clearTimeout(timer);
        ad.removeAllListeners();
        if (ok) resolve();
        else reject(new Error('廣告未完成，沒有領取獎勵。'));
      };
      let timer = setTimeout(finish, 15000);
      ad.addAdEventListener(AdEventType.ERROR, () => finish());
      ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
        clearTimeout(timer);
        timer = setTimeout(finish, 180000);
        void ad.show().catch(() => finish());
      });
      ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
      });
      ad.addAdEventListener(AdEventType.CLOSED, () => finish(earned));
      try {
        ad.load();
      } catch {
        finish();
      }
    });
  } finally {
    active = false;
  }
}
