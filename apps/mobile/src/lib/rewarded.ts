import { showLevelPlay, type Network } from './levelplay';
import Constants from 'expo-constants';
import { Alert, Platform } from 'react-native';
import registeredAdMob from '../../admob-public.json';
import { type AdPlacement, unitFor } from './liveops.logic';

const pub = Constants.expoConfig?.extra?.adPublisher?.[Platform.OS];
const units =
  Platform.OS === 'ios'
    ? (process.env.EXPO_PUBLIC_ADMOB_IOS_UNITS ?? JSON.stringify(registeredAdMob.ios.units))
    : (process.env.EXPO_PUBLIC_ADMOB_ANDROID_UNITS ?? JSON.stringify(registeredAdMob.android.units));
const network = Constants.expoConfig?.extra?.levelplay?.[Platform.OS] as Network | undefined;
export const lpApp = network?.appKey;
export const rewardUnit = (p: AdPlacement) => (network ? 'lp/' + network.unit : unitFor(pub, units, p));
export const lpUnit = network?.unit;
export const hasAdConfig = !!network || (!!pub && !!units);
let active = false;
const testDeviceIdentifiers = Constants.expoConfig?.extra?.admobTestDeviceIds as string[] | undefined;

export async function prepareAdPrivacy() {
  if (!hasAdConfig || network) return;
  const { AdsConsent } = await import('react-native-google-mobile-ads');
  await AdsConsent.requestInfoUpdate({ testDeviceIdentifiers });
}
// A session-only opt-in keeps the initial LevelPlay launch independent of Google UMP availability.
// No personalised ads or cross-app tracking consent is inferred from this choice.
let allowedUser: string | undefined;
async function chooseLevelPlay(userId: string) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      '獎勵廣告隱私選項',
      '播放廣告時，Unity 和 ironSource 會處理裝置資訊、IP 位址及廣告互動紀錄，並使用代碼確認獎勵。此選項只適用本次開啟 App 期間，可在設定中撤回。',
      [
        {
          text: '暫不觀看',
          style: 'cancel',
          onPress: () => {
            allowedUser = undefined;
            resolve(false);
          },
        },
        {
          text: '允許播放',
          onPress: () => {
            allowedUser = userId;
            resolve(true);
          },
        },
      ],
      { cancelable: false },
    );
  });
}
// Ask locally before creating a session on the server. The local ID never goes to the SDK.
export async function authorizeLevelPlay(userId: string) {
  if (!network || active) throw new Error('目前無法播放廣告');
  if (allowedUser !== userId && !(await chooseLevelPlay(userId)))
    throw Object.assign(new Error('未播放廣告。'), { name: 'RewardedAdIncomplete' });
}

export async function privacyOptions() {
  if (network) {
    if (!allowedUser) return false;
    await chooseLevelPlay(allowedUser);
    return true;
  }
  const { AdsConsent, AdsConsentPrivacyOptionsRequirementStatus } = await import('react-native-google-mobile-ads');
  const info = await AdsConsent.requestInfoUpdate({ testDeviceIdentifiers });
  if (info.privacyOptionsRequirementStatus !== AdsConsentPrivacyOptionsRequirementStatus.REQUIRED) return false;
  await AdsConsent.showPrivacyOptionsForm();
  return true;
}

/** Called only for a player-initiated reward. Never treat a client event as verification. */
export async function playRewarded(placement: AdPlacement, session: string, alias?: string, userId?: string) {
  const unit = rewardUnit(placement);
  if (!unit || active) throw new Error('目前無法播放廣告');
  active = true;
  try {
    if (network) {
      if (!alias || !userId || allowedUser !== userId)
        throw Object.assign(new Error('未播放廣告。'), { name: 'RewardedAdIncomplete' });
      return await showLevelPlay(network, placement, session, alias);
    }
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
