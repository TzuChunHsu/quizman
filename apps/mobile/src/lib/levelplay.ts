import type { AdPlacement } from './liveops.logic';

export interface Network {
  appKey: string;
  unit: string;
}
let initialized: { alias: string; ready: Promise<void> } | undefined;
function incomplete(message = '目前沒有可播放的廣告，請稍後再試。') {
  return Object.assign(new Error(message), { name: 'RewardedAdIncomplete' });
}

async function initialize(sdk: typeof import('unity-levelplay-mediation'), appKey: string, alias: string) {
  // Do not infer permission for personalised ads from permission to make a request.
  await sdk.LevelPlayPrivacySettings.setGDPRConsent(false);
  await sdk.LevelPlayPrivacySettings.setCCPA(true);
  await new Promise<void>((resolve, reject) => {
    const req = sdk.LevelPlayInitRequest.builder(appKey).withUserId(alias).build();
    void sdk.LevelPlay.init(req, { onInitSuccess: () => resolve(), onInitFailed: () => reject(incomplete()) }).catch(
      reject,
    );
  });
}

export async function showLevelPlay(network: Network, placement: AdPlacement, session: string, alias: string) {
  if (!/^[a-f0-9]{32}$/.test(alias)) throw incomplete();
  // The SDK sets its signed user identifier once per process. Never reuse it across accounts.
  if (initialized && initialized.alias !== alias) throw incomplete('帳號已切換，請重新啟動 App 再觀看廣告。');
  const sdk = await import('unity-levelplay-mediation');
  if (!initialized)
    initialized = {
      alias,
      ready: initialize(sdk, network.appKey, alias).catch((e) => {
        initialized = undefined;
        throw e;
      }),
    };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      initialized.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(incomplete()), 15000);
      }),
    ]);
  } catch {
    throw incomplete();
  } finally {
    clearTimeout(timer);
  }
  const ad = new sdk.LevelPlayRewardedAd(network.unit);
  try {
    await new Promise<void>((resolve, reject) => {
      let done = false;
      let showing = false;
      const finish = (error?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const interrupted = () => finish(showing ? new Error('廣告播放中斷，稍後可確認獎勵。') : incomplete());
      timer = setTimeout(interrupted, 15000);
      ad.setListener({
        onAdLoaded: () => {
          if (done || showing) return;
          showing = true;
          clearTimeout(timer);
          timer = setTimeout(interrupted, 180000);
          void ad.showAd(placement).catch(interrupted);
        },
        onAdDisplayed: () => {},
        onAdLoadFailed: () => finish(incomplete()),
        onAdDisplayFailed: () => finish(incomplete()),
        // Close can precede the reward event. Only the authenticated server receipt counts.
        onAdClosed: () => finish(),
        onAdRewarded: () => {},
      });
      void sdk.LevelPlay.setDynamicUserId(session.replaceAll('-', ''))
        .then(() => (done ? undefined : ad.loadAd()))
        .catch(interrupted);
    });
  } finally {
    clearTimeout(timer);
    await ad.remove().catch(() => undefined);
  }
}
