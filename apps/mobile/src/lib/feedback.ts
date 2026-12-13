/**
 * Sound & haptics (plan §05 Fever/audio). Preloaded, independently switchable, respects reduce-motion/settings.
 * Failures are swallowed: feedback must never block answering or submitting.
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useSegments } from 'expo-router';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { cueChannels } from './remote-config.logic';
import { volumeFraction } from './settings.logic';

const effects = {
  countdown_tick: require('../../assets/audio/countdown_tick.m4a'),
  timeout: require('../../assets/audio/timeout.m4a'),
  correct: require('../../assets/audio/correct.m4a'),
  wrong: require('../../assets/audio/wrong.m4a'),
  lock: require('../../assets/audio/lock.m4a'),
  fever: require('../../assets/audio/fever_start.m4a'),
  stamp: require('../../assets/audio/reveal.m4a'),
  start: require('../../assets/audio/game_start.m4a'),
  question: require('../../assets/audio/question_enter.m4a'),
  equip: require('../../assets/audio/equip.m4a'),
  purchase: require('../../assets/audio/purchase_success.m4a'),
  coin: require('../../assets/audio/coin_claim.m4a'),
  victory: require('../../assets/audio/victory.m4a'),
  defeat: require('../../assets/audio/defeat.m4a'),
  draw: require('../../assets/audio/draw.m4a'),
  combo: require('../../assets/audio/combo_up.m4a'),
  // Category Survival (逛三園); names match the asset ids, so the soundAssetIds allowlist applies as-is
  cs_category_reveal: require('../../assets/audio/cs_category_reveal.m4a'),
  cs_your_turn: require('../../assets/audio/cs_your_turn.m4a'),
  cs_spotlight: require('../../assets/audio/cs_spotlight.m4a'),
  cs_valid: require('../../assets/audio/cs_valid.m4a'),
  cs_duplicate: require('../../assets/audio/cs_duplicate.m4a'),
  cs_invalid: require('../../assets/audio/cs_invalid.m4a'),
  cs_eliminated: require('../../assets/audio/cs_eliminated.m4a'),
  cs_final_duel: require('../../assets/audio/cs_final_duel.m4a'),
  cs_survivor: require('../../assets/audio/cs_survivor.m4a'),
  cs_first_out: require('../../assets/audio/cs_first_out.m4a'),
};
export type Cue = keyof typeof effects;
const players = new Map<Cue, AudioPlayer>();
function player(c: Cue) {
  let p = players.get(c);
  if (!p) {
    p = createAudioPlayer(effects[c]);
    players.set(c, p);
  }
  return p;
}
const music = {
  lobby: require('../../assets/audio/bgm_lobby.m4a'),
  stage: require('../../assets/audio/bgm_stage.m4a'),
  results: require('../../assets/audio/bgm_results.m4a'),
};
export function useGameAudio() {
  const route = useSegments()[0];
  const settings = useSession((s) => s.settings);
  const ids = useDisplay((s) => s.display.presentation.soundAssetIds);
  const signedIn = useSession((s) => s.signedIn);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [resultRoute, setResultRoute] = useState<string | null>(null);
  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: false, shouldPlayInBackground: false }).catch(() => undefined);
    for (const name of ['lock', 'correct', 'wrong', 'fever'] as const) {
      try {
        player(name);
      } catch {
        /* optional */
      }
    }
    const sub = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => {
      sub.remove();
      for (const p of players.values()) p.remove();
      players.clear();
    };
  }, []);
  useEffect(() => {
    setResultRoute(null);
  }, [route]);
  useEffect(() => {
    onResult = (done) => setResultRoute(done ? (route ?? null) : null);
    return () => {
      onResult = undefined;
    };
  }, [route]);
  const track = route && resultRoute === route ? 'results' : route === 'match' || route === 'run' ? 'stage' : 'lobby';
  const enabled = !ids || ids.includes('bgm_' + track);
  const volume = volumeFraction(settings);
  useEffect(() => {
    if (!enabled || !active || !signedIn || !settings.bgm || !volume) return;
    let p: AudioPlayer | undefined;
    try {
      p = createAudioPlayer(music[track]);
      p.loop = true;
      p.volume = volume * 0.28;
      p.play();
    } catch {
      /* gameplay works without audio */
    }
    return () => p?.remove();
  }, [enabled, active, signedIn, settings.bgm, track, volume]);
}
let onResult: ((done: boolean) => void) | undefined;
export function resultMusic(done: boolean) {
  onResult?.(done);
}

const assetNames: Partial<Record<Cue, string>> = {
  fever: 'fever_start',
  stamp: 'reveal',
  start: 'game_start',
  question: 'question_enter',
  purchase: 'purchase_success',
  coin: 'coin_claim',
  combo: 'combo_up',
};
export function cue(c: Cue) {
  const ids = useDisplay.getState().display.presentation.soundAssetIds;
  const settings = useSession.getState().settings;
  const ch = cueChannels(settings, useDisplay.getState().display, c === 'fever' || c === 'lock' ? c : 'stamp');
  try {
    if (ch.sound && (!ids || ids.includes(assetNames[c] ?? c))) {
      const p = player(c);
      p.volume = volumeFraction(settings);
      void p
        .seekTo(0)
        .then(() => {
          if (players.get(c) === p && AppState.currentState === 'active') p.play();
        })
        .catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
  if (
    ch.haptic &&
    ['correct', 'wrong', 'fever', 'lock', 'cs_your_turn', 'cs_valid', 'cs_invalid', 'cs_duplicate'].includes(c)
  ) {
    const h =
      c === 'correct' || c === 'fever' || c === 'cs_valid'
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : c === 'wrong' || c === 'cs_invalid' || c === 'cs_duplicate'
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
          : Haptics.selectionAsync();
    h.catch(() => undefined);
  }
}
