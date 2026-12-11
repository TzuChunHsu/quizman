/**
 * Sound & haptics (plan §05 Fever/audio). Preloaded, independently switchable, respects reduce-motion/settings.
 * Failures are swallowed: feedback must never block answering or submitting.
 */
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { cueChannels } from './remote-config.logic';
import { volumeFraction } from './settings.logic';

type Cue = 'correct' | 'wrong' | 'lock' | 'fever' | 'stamp';
const players = new Map<Cue, AudioPlayer>();

/** Assets are added by the Owner (licensed sound files); missing assets simply disable that cue. */
export async function preloadAudio(sources: Partial<Record<Cue, number>>) {
  try {
    await setAudioModeAsync({ playsInSilentMode: false });
    for (const [cue, src] of Object.entries(sources)) if (src) players.set(cue as Cue, createAudioPlayer(src));
  } catch {
    /* audio unavailable: silent */
  }
}

export function cue(c: Cue) {
  const settings = useSession.getState().settings;
  const ch = cueChannels(settings, useDisplay.getState().display, c);
  try {
    if (ch.sound) {
      const p = players.get(c);
      if (p) {
        p.volume = volumeFraction(settings);
        p.seekTo(0);
        p.play();
      }
    }
  } catch {
    /* ignore */
  }
  if (ch.haptic) {
    const h =
      c === 'correct' || c === 'fever'
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : c === 'wrong'
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
          : Haptics.selectionAsync();
    h.catch(() => undefined);
  }
}
