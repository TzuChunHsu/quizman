// Expo's development preview does not load native AdMob modules.
import type { AdPlacement } from './liveops.logic';
export const lpApp = undefined;
export const hasAdConfig = false;
export const rewardUnit = (_placement: AdPlacement) => null;
export const prepareAdPrivacy = async () => undefined;
export const privacyOptions = async () => false;
export async function playRewarded(_placement: AdPlacement, _session: string, _alias?: string): Promise<void> {
  throw new Error('請使用手機 App 觀看獎勵廣告。');
}
