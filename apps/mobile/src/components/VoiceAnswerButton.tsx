/**
 * Voice input for typed answers (極限攻防, ADR 0037). The system speech recogniser turns speech into text and puts it
 * in the answer box; the player still presses 送出, so a misheard word never costs a wrong-answer penalty by itself.
 * The recogniser is the platform's (Apple Speech on iOS, the device's speech service on Android): QuizMan never
 * records, stores or uploads audio. A build without the native module (Expo Go, web) shows no button.
 */
import { requireOptionalNativeModule } from 'expo';
import type { ExpoSpeechRecognitionModuleType } from 'expo-speech-recognition/build/ExpoSpeechRecognitionModule.types';
import { useEffect, useRef, useState } from 'react';
import { spokenAnswer } from '../lib/duel.logic';
import { Button } from './ui';

let speech: ExpoSpeechRecognitionModuleType | null | undefined;
function speechModule(): ExpoSpeechRecognitionModuleType | null {
  if (speech === undefined) {
    try {
      speech = requireOptionalNativeModule<ExpoSpeechRecognitionModuleType>('ExpoSpeechRecognition');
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
  onText,
  onNotice,
}: {
  disabled: boolean;
  /** the recognised words so far (interim results while the player speaks, then the final text) */
  onText(text: string): void;
  onNotice(text: string | null): void;
}) {
  const [listening, setListening] = useState(false);
  const live = useRef({ onText, onNotice });
  live.current = { onText, onNotice };
  const available = voiceInputAvailable();

  useEffect(() => {
    const m = speechModule();
    if (!m) return;
    const subs = [
      m.addListener('result', (e) => {
        const text = spokenAnswer(e.results[0]?.transcript ?? '');
        if (text) live.current.onText(text);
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
      for (const s of subs) s.remove();
      m.abort();
    };
  }, []);

  // a new turn or question stops listening
  useEffect(() => {
    if (disabled && listening) speechModule()?.stop();
  }, [disabled, listening]);

  if (!available) return null;

  const toggle = async () => {
    const m = speechModule();
    if (!m) return;
    if (listening) {
      m.stop();
      return;
    }
    const permission = await m.requestPermissionsAsync();
    if (!permission.granted) {
      live.current.onNotice('需要麥克風與語音辨識權限才能用語音輸入，可以到系統設定開啟');
      return;
    }
    live.current.onNotice(null);
    setListening(true);
    m.start({ lang: 'zh-TW', interimResults: true, maxAlternatives: 1, continuous: false, addsPunctuation: false });
  };

  return (
    <Button
      label={listening ? '停止' : '語音'}
      icon={listening ? 'stop' : 'mic'}
      kind="quiet"
      compact
      disabled={disabled}
      onPress={() => void toggle()}
      accessibilityHint={listening ? '停止語音輸入' : '說出答案，文字會填進答案欄，再按送出'}
    />
  );
}
