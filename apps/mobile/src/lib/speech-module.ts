import { requireOptionalNativeModule } from 'expo';
import type { ExpoSpeechRecognitionModuleType } from 'expo-speech-recognition/build/ExpoSpeechRecognitionModule.types';

/** The platform's speech recogniser; null in a build that does not contain it (Expo Go). */
export function loadSpeechModule(): ExpoSpeechRecognitionModuleType | null {
  return requireOptionalNativeModule<ExpoSpeechRecognitionModuleType>('ExpoSpeechRecognition');
}
