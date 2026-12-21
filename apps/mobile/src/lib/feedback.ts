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
import { musicFraction, volumeFraction } from './settings.logic';
import { LruPool } from './audio-pool.logic';

const effects = {
  fast_correct: require('../../assets/audio/fast_correct.m4a'),
  opponent_overtaken: require('../../assets/audio/opponent_overtaken.m4a'),
  streak_breaker: require('../../assets/audio/streak_breaker.m4a'),
  final_question: require('../../assets/audio/final_question.m4a'),
  combo_start: require('../../assets/audio/combo_start.m4a'),
  fever_end: require('../../assets/audio/fever_end.m4a'),
  personal_best: require('../../assets/audio/personal_best.m4a'),
  level_up: require('../../assets/audio/level_up.m4a'),
  rank_up: require('../../assets/audio/rank_up.m4a'),
  achievement: require('../../assets/audio/achievement.m4a'),
  match_found: require('../../assets/audio/match_found.m4a'),
  coin_claim: require('../../assets/audio/coin_claim.m4a'),
  gem_claim: require('../../assets/audio/gem_claim.m4a'),
  gift_open: require('../../assets/audio/gift_open.m4a'),
  ui_tap: require('../../assets/audio/ui_tap.m4a'),
  cs_last_three: require('../../assets/audio/cs_last_three.m4a'),
  cs_record: require('../../assets/audio/cs_record.m4a'),
  spark_gain: require('../../assets/audio/spark_gain.m4a'),
  buzz_in: require('../../assets/audio/buzz_in.m4a'),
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
// The cues a match needs with no load delay stay loaded; others share a small least-recently-used pool, so a
// long session does not keep one native player per cue (there are more than forty) for the life of the app.
const PINNED_CUES: ReadonlySet<Cue> = new Set<Cue>(['lock', 'correct', 'wrong', 'fever']);
const SFX_POOL_SIZE = 12;
const players = new LruPool<Cue, AudioPlayer>(
  SFX_POOL_SIZE,
  PINNED_CUES,
  (c) => createAudioPlayer(effects[c]),
  (p) => p.remove(),
);
function player(c: Cue) {
  return players.get(c);
}
const music = {
  lobby: require('../../assets/audio/bgm_lobby.m4a'),
  stage: require('../../assets/audio/bgm_stage.m4a'),
  results: require('../../assets/audio/bgm_results.m4a'),
  battle: require('../../assets/audio/bgm_battle.m4a'),
};
/** counts battle entries so 「每場輪換」 switches loops from one match to the next */
let battles = 0;
export function useGameAudio() {
  const route = useSegments()[0];
  const settings = useSession((s) => s.settings);
  const ids = useDisplay((s) => s.display.presentation.soundAssetIds);
  const musicOn = useDisplay((s) => settings.bgm ?? s.display.presentation.audioDefault);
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
    const sub = AppState.addEventListener('change', (state) => {
      setActive(state === 'active');
      // nothing plays in the background, so free every non-core player until the app comes back
      if (state === 'background') players.releaseUnpinned();
    });
    return () => {
      sub.remove();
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
  const scene = route && resultRoute === route ? 'results' : route === 'match' || route === 'run' ? 'stage' : 'lobby';
  const choice = settings.battleMusic ?? 'arena';
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (scene === 'stage') setRound(++battles);
  }, [scene]);
  const track: keyof typeof music =
    scene !== 'stage'
      ? scene
      : choice === 'showdown' || (choice === 'alternate' && round % 2 === 0)
        ? 'battle'
        : 'stage';
  // the published sound list names the scene loops; the showdown loop rides on the stage entry
  const enabled = !ids || ids.includes('bgm_' + scene);
  const volume = musicFraction(settings);
  useEffect(() => {
    if (!enabled || !active || !signedIn || !musicOn || settings.lowPowerMode || !volume) return;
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
  }, [enabled, active, signedIn, musicOn, settings.lowPowerMode, track, volume]);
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
  const ch = cueChannels(
    settings,
    useDisplay.getState().display,
    c === 'fever_end' ? 'fever' : c === 'buzz_in' ? 'lock' : c === 'fever' || c === 'lock' ? c : 'stamp',
  );
  try {
    if (ch.sound && AppState.currentState === 'active' && (!ids || ids.includes(assetNames[c] ?? c))) {
      const p = player(c);
      p.volume = volumeFraction(settings);
      void p
        .seekTo(0)
        .then(() => {
          if (players.peek(c) === p && AppState.currentState === 'active') p.play();
        })
        .catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
  if (
    ch.haptic &&
    AppState.currentState === 'active' &&
    [
      'correct',
      'wrong',
      'fever',
      'lock',
      'buzz_in',
      'fast_correct',
      'cs_your_turn',
      'cs_valid',
      'cs_invalid',
      'cs_duplicate',
    ].includes(c)
  ) {
    const h =
      c === 'correct' || c === 'fast_correct' || c === 'fever' || c === 'cs_valid'
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : c === 'wrong' || c === 'cs_invalid' || c === 'cs_duplicate'
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
          : Haptics.selectionAsync();
    h.catch(() => undefined);
  }
}

export function lightHaptic() {
  const { settings } = useSession.getState();
  if (AppState.currentState === 'active' && cueChannels(settings, useDisplay.getState().display, 'stamp').haptic)
    void Haptics.selectionAsync().catch(() => undefined);
}
