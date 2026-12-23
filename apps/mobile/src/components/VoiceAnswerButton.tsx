/**
 * Voice input for typed answers: 極限攻防, 逛三園 and every other typed question (ADR 0037). The system speech
 * recogniser turns speech into text and puts it in the answer box; the player still presses 送出, so a misheard word
 * never costs a wrong-answer penalty by itself. Only 「pass」 and 「跳過」 act at once (Owner 2026-12-22). Once a player answers by voice, the microphone opens by itself on
 * their next turn until they touch the answer box again. The recogniser is the platform's (Apple Speech on iOS, the
 * device's speech service on Android): QuizMan never records, stores or uploads audio. The key is always
 * there; where the device has no recogniser, pressing it says so.
 */
import { Image } from 'expo-image';
import type { ExpoSpeechRecognitionModuleType } from 'expo-speech-recognition/build/ExpoSpeechRecognitionModule.types';
import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Platform, Pressable, StyleSheet } from 'react-native';
import { create } from 'zustand';
import { isSpokenSkip, spokenAnswer } from '../lib/duel.logic';
import { loadSpeechModule } from '../lib/speech-module';
import { useGameplayReduceMotion } from './play-feedback';

const KEY = require('../../assets/r6/mic-key.webp') as number;
const KEY_ON = require('../../assets/r6/mic-key-on.webp') as number;

/** Whether this player is answering by voice right now; kept for the session only. */
export const useVoiceMode = create<{ on: boolean; set(on: boolean): void }>((set) => ({
  on: false,
  set: (on) => set({ on }),
}));

let speech: ExpoSpeechRecognitionModuleType | null | undefined;
function speechModule(): ExpoSpeechRecognitionModuleType | null {
  if (speech === undefined) {
    try {
      speech = loadSpeechModule();
    } catch {
      speech = null;
    }
  }
  return speech;
}

export function voiceInputAvailable(): boolean {
  try {
    return speechModule()?.isRecognitionAvailable() ?? false;
  } catch {
    return false;
  }
}

export function VoiceAnswerButton({
  disabled,
  turn,
  onText,
  onSkip,
  onNotice,
}: {
  disabled: boolean;
  /** changes with every turn or question; in voice mode the microphone opens again on each */
  turn: string | number;
  /** the recognised words so far (interim results while the player speaks, then the final text) */
  onText(text: string): void;
  /** saying 「pass」 or 「跳過」 gives the question up; left out where there is nothing to skip */
  onSkip?(): void;
  onNotice(text: string | null): void;
}) {
  const [listening, setListening] = useState(false);
  const live = useRef({ onText, onSkip, onNotice });
  live.current = { onText, onSkip, onNotice };
  const skip = useRef<ReturnType<typeof setTimeout> | null>(null);
  const available = voiceInputAvailable();

  useEffect(() => {
    const m = speechModule();
    if (!m) return;
    const subs = [
      m.addListener('result', (e) => {
        const said = e.results[0]?.transcript ?? '';
        if (skip.current) clearTimeout(skip.current);
        skip.current = null;
        const text = spokenAnswer(said);
        if (text) live.current.onText(text);
        if (!live.current.onSkip || !isSpokenSkip(said)) return;
        // a half-heard sentence may only begin with 「跳過」: wait a moment for more words unless this is the last result
        skip.current = setTimeout(
          () => {
            skip.current = null;
            m.abort();
            live.current.onText('');
            live.current.onSkip?.();
          },
          e.isFinal ? 0 : 600,
        );
      }),
      m.addListener('end', () => setListening(false)),
      m.addListener('error', (e) => {
        setListening(false);
        if (e.error === 'aborted' || e.error === 'no-speech') return;
        live.current.onNotice(
          e.error === 'not-allowed' ? '需要麥克風與語音辨識權限才能用語音輸入' : '這次沒聽清楚，請再說一次或用打字',
        );
      }),
    ];
    return () => {
      if (skip.current) clearTimeout(skip.current);
      for (const s of subs) s.remove();
      m.abort();
    };
  }, []);

  // the words belong to the question they were said for
  useEffect(
    () => () => {
      if (skip.current) clearTimeout(skip.current);
      skip.current = null;
    },
    [turn],
  );
  // a new turn or question stops listening
  useEffect(() => {
    if (disabled && listening) speechModule()?.stop();
  }, [disabled, listening]);

  const listen = async () => {
    const m = speechModule();
    if (!m || !voiceInputAvailable()) {
      useVoiceMode.getState().set(false);
      live.current.onNotice(
        Platform.OS === 'android'
          ? '這支手機沒有語音辨識服務，請先安裝或開啟「Google 語音辨識」'
          : '這台裝置現在不能用語音辨識，請用打字',
      );
      return;
    }
    const permission = await m.requestPermissionsAsync();
    if (!permission.granted) {
      useVoiceMode.getState().set(false);
      live.current.onNotice('需要麥克風與語音辨識權限才能用語音輸入，可以到系統設定開啟');
      return;
    }
    live.current.onNotice(null);
    Keyboard.dismiss();
    setListening(true);
    m.start({ lang: 'zh-TW', interimResults: true, maxAlternatives: 1, continuous: false, addsPunctuation: false });
  };
  const open = useRef(listen);
  open.current = listen;
  useEffect(() => {
    if (!disabled && available && useVoiceMode.getState().on) void open.current();
  }, [available, disabled, turn]);

  const reduce = useGameplayReduceMotion();
  const ring = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    ring.setValue(0);
    if (!listening || reduce) return;
    const loop = Animated.loop(Animated.timing(ring, { toValue: 1, duration: 1100, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [listening, reduce, ring]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={listening ? '停止語音輸入' : '用說的回答'}
      accessibilityHint={
        listening
          ? undefined
          : onSkip
            ? '說出答案，文字會填進答案欄，再按送出；說「跳過」就換下一題'
            : '說出答案，文字會填進答案欄，再按送出'
      }
      accessibilityState={{ disabled, selected: listening }}
      disabled={disabled}
      onPress={() => {
        if (listening) {
          speechModule()?.stop();
          return;
        }
        useVoiceMode.getState().set(true);
        void listen();
      }}
      style={({ pressed }) => [s.key, (pressed || disabled) && { opacity: 0.6 }]}
    >
      <Animated.View
        style={[
          s.ring,
          {
            opacity: listening ? ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }) : 0,
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.5] }) }],
          },
        ]}
      />
      <Image source={listening ? KEY_ON : KEY} style={s.face} transition={0} accessible={false} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  key: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  face: { width: 56, height: 56, margin: -2 },
  ring: { position: 'absolute', width: 52, height: 52, borderRadius: 26, borderWidth: 3, borderColor: '#FF8A6E' },
});
