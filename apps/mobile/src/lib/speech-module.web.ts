import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import type { ExpoSpeechRecognitionModuleType } from 'expo-speech-recognition/build/ExpoSpeechRecognitionModule.types';

/** The browser's own recogniser, where it has one. */
export function loadSpeechModule(): ExpoSpeechRecognitionModuleType | null {
  return 'webkitSpeechRecognition' in globalThis || 'SpeechRecognition' in globalThis
    ? (ExpoSpeechRecognitionModule as ExpoSpeechRecognitionModuleType)
    : null;
}
