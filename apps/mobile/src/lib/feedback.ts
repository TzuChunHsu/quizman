/**
 * Sound & haptics (plan §05 Fever/audio). Preloaded, independently switchable, respects reduce-motion/settings.
 * Failures are swallowed: feedback must never block answering or submitting.
 */
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { usePathname, useSegments } from 'expo-router';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useDisplay } from '../state/display';
import { useSession } from '../state/session';
import { useMatchTicket } from '../state/match';
import { cueChannels } from './remote-config.logic';
import { volumeFraction } from './settings.logic';
import { LruPool, retirePlayer } from './audio-pool.logic';
import { loadQuickSounds, playQuickSound } from './quick-sound';
import { audioScene, musicAllowed, trimForTrack, type BattlePhase } from './music-scenes.logic';

const effects = {
  fast_correct: require('../../assets/audio/fast_correct.m4a'),
  opponent_overtaken: require('../../assets/audio/opponent_overtaken.m4a'),
  streak_breaker: require('../../assets/audio/streak_breaker.m4a'),
  final_question: require('../../assets/audio/final_question.m4a'),
  heartbeat: require('../../assets/audio/heartbeat.m4a'),
  comeback: require('../../assets/audio/comeback.m4a'),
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
const SFX_POOL_SIZE = 20;
/** Players that stand at the start of their sound and can play in the same frame. */
const rewound = new WeakSet<AudioPlayer>();
const startedAt = new WeakMap<AudioPlayer, number>();
const playRequest = new WeakMap<AudioPlayer, symbol>();
/**
 * A seek takes a trip to the native player, and doing it before every play made each sound late. So a player winds
 * back as soon as its sound is over and waits at the start.
 */
function createEffect(c: Cue): AudioPlayer {
  const p = createAudioPlayer(effects[c]);
  rewound.add(p);
  p.addListener('playbackStatusUpdate', (status) => {
    // the end of an earlier play can be reported after the next one began
    if (!status.didJustFinish || Date.now() - (startedAt.get(p) ?? 0) < 100) return;
    try {
      p.pause(); // Android would start again from the beginning after the seek
      const finished = playRequest.get(p);
      void p.seekTo(0).then(
        () => {
          if (playRequest.get(p) === finished) rewound.add(p);
        },
        () => undefined,
      );
    } catch {
      /* the player was released meanwhile */
    }
  });
  return p;
}
const players = new LruPool<Cue, AudioPlayer>(SFX_POOL_SIZE, PINNED_CUES, createEffect, retirePlayer);
function player(c: Cue) {
  return players.get(c);
}
/** Keys are pressed faster than one player can wind back, so the click has a second one to take turns with. */
let spareTap: AudioPlayer | null = null;
function freeTap(): AudioPlayer {
  const main = player('ui_tap');
  if (rewound.has(main)) return main;
  spareTap ??= createEffect('ui_tap');
  return spareTap;
}
const music = {
  lobby: require('../../assets/audio/bgm_lobby.m4a'),
  stage: require('../../assets/audio/bgm_stage.m4a'),
  final: require('../../assets/audio/bgm_final.m4a'),
  friends: require('../../assets/audio/bgm_friends.m4a'),
  solo: require('../../assets/audio/bgm_solo.m4a'),
  results: require('../../assets/audio/bgm_results.m4a'),
};
export function useGameAudio() {
  const route = useSegments()[0];
  const path = usePathname();
  const ticket = useMatchTicket((s) => s.t);
  const settings = useSession((s) => s.settings);
  const ids = useDisplay((s) => s.display.presentation.soundAssetIds);
  const musicOn = useDisplay((s) => settings.bgm ?? s.display.presentation.audioDefault);
  const signedIn = useSession((s) => s.signedIn);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [resultPath, setResultPath] = useState<string | null>(null);
  const [battle, setBattle] = useState<{ path: string; phase: BattlePhase } | null>(null);
  const musicPlayer = useRef<AudioPlayer | null>(null);
  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: false, shouldPlayInBackground: false }).catch(() => undefined);
    const first: Cue[] = ['ui_tap', ...PINNED_CUES, 'gift_open', 'coin_claim'];
    warmCues(first);
    // the click of a key comes first, then what a match needs, then everything else
    void loadQuickSounds([...first.map((c) => effects[c]), ...Object.values(effects)]);
    const sub = AppState.addEventListener('change', (state) => {
      setActive(state === 'active');
      // nothing plays in the background, so free every non-core player until the app comes back
      if (state !== 'background') return;
      players.releaseUnpinned();
      if (spareTap) retirePlayer(spareTap);
      spareTap = null;
    });
    return () => {
      sub.remove();
      players.clear();
      if (spareTap) retirePlayer(spareTap);
      spareTap = null;
    };
  }, []);
  useEffect(() => {
    onResult = (done) => setResultPath((prev) => (done ? path : prev === path ? null : prev));
    onBattle = (phase) => setBattle(phase ? { path, phase } : null);
    return () => {
      onResult = undefined;
      onBattle = undefined;
      setBattle(null);
      setResultPath((prev) => (prev === path ? null : prev));
    };
  }, [path]);
  const track = audioScene(route, path, ticket, resultPath, battle);
  const enabled = musicAllowed(track, ids);
  const volume = volumeFraction(settings, 'bgm');
  const shouldCreate = enabled && active && signedIn && musicOn && !settings.lowPowerMode;
  useEffect(() => {
    if (!shouldCreate) return;
    try {
      const p = createAudioPlayer(music[track]);
      musicPlayer.current = p;
      p.loop = true;
    } catch {
      /* gameplay works without audio */
    }
    return () => {
      const p = musicPlayer.current;
      musicPlayer.current = null;
      if (p) retirePlayer(p);
    };
  }, [shouldCreate, track]);

  // Gain changes don't destroy the native player or restart the loop.
  useEffect(() => {
    const p = musicPlayer.current;
    if (!p || !shouldCreate) return;
    try {
      p.volume = volume * trimForTrack(track);
      if (volume === 0) p.pause();
      else if (!p.playing) p.play();
    } catch {
      /* gameplay works without audio */
    }
  }, [shouldCreate, track, volume]);
}
let onResult: ((done: boolean) => void) | undefined;
let onBattle: ((phase: BattlePhase | null) => void) | undefined;
/** The match screen says when the fight is on, and when it reaches the multiplied questions. */
export function battleMusic(phase: BattlePhase | null) {
  onBattle?.(phase);
}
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
      const volume = volumeFraction(settings, 'sfx');
      if (playQuickSound(effects[c], volume)) return haptic(c, ch.haptic);
      const p = c === 'ui_tap' ? freeTap() : player(c);
      const request = Symbol();
      playRequest.set(p, request);
      p.volume = volume;
      if (rewound.delete(p)) {
        startedAt.set(p, Date.now());
        p.play();
      } else
        void p
          .seekTo(0)
          .then(() => {
            if (
              playRequest.get(p) !== request ||
              (c !== 'ui_tap' && players.peek(c) !== p) ||
              AppState.currentState !== 'active'
            )
              return;
            rewound.delete(p);
            startedAt.set(p, Date.now());
            p.play();
          })
          .catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
  haptic(c, ch.haptic);
}

function haptic(c: Cue, on: boolean) {
  if (
    on &&
    AppState.currentState === 'active' &&
    [
      'correct',
      'wrong',
      'fever',
      'lock',
      'buzz_in',
      'fast_correct',
      'final_question',
      'heartbeat',
      'comeback',
      'cs_your_turn',
      'cs_valid',
      'cs_invalid',
      'cs_duplicate',
    ].includes(c)
  ) {
    const h =
      c === 'final_question' || c === 'heartbeat'
        ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
        : c === 'correct' || c === 'fast_correct' || c === 'fever' || c === 'cs_valid' || c === 'comeback'
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
          : c === 'wrong' || c === 'cs_invalid' || c === 'cs_duplicate'
            ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
            : Haptics.selectionAsync();
    h.catch(() => undefined);
  }
}

/** Loads sounds a page is about to need, so that the first one is not late. */
export function warmCues(cues: readonly Cue[]) {
  for (const c of cues) {
    try {
      player(c);
    } catch {
      /* optional */
    }
  }
}

export function lightHaptic() {
  const { settings } = useSession.getState();
  if (AppState.currentState === 'active' && cueChannels(settings, useDisplay.getState().display, 'stamp').haptic)
    void Haptics.selectionAsync().catch(() => undefined);
}
