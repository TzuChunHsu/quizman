/**
 * Short sounds through Android's SoundPool (modules/quick-sound), which plays a decoded sound in the same moment.
 * expo-audio starts a media player for every play there, and that is heard as a late click. Elsewhere, and in a build
 * without the module, nothing is loaded here and the sounds stay with expo-audio.
 */
import { Asset } from 'expo-asset';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface QuickSoundModule {
  load(uri: string): Promise<number>;
  play(id: number, volume: number): boolean;
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<QuickSoundModule>('QuickSound') : null;
const ids = new Map<number, number>();
const asked = new Set<number>();

/** Decodes the sounds one after the other, the first ones first. A sound that fails stays with expo-audio. */
export async function loadQuickSounds(sources: readonly number[]): Promise<void> {
  if (!native) return;
  for (const source of sources) {
    if (asked.has(source)) continue;
    asked.add(source);
    try {
      const asset = await Asset.fromModule(source).downloadAsync();
      if (asset.localUri) ids.set(source, await native.load(asset.localUri));
    } catch {
      /* expo-audio plays it */
    }
  }
}

/** True when the sound was handed over; false leaves it to the caller. */
export function playQuickSound(source: number, volume: number): boolean {
  const id = ids.get(source);
  if (!native || id === undefined) return false;
  try {
    native.play(id, volume);
    return true;
  } catch {
    return false;
  }
}
