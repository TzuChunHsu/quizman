import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useGameplayReduceMotion } from './play-feedback';

/** Continuous loops run only on the queue screen, and only while it is in front. */
export function useArenaMotion() {
  const focused = useIsFocused();
  const reduce = useGameplayReduceMotion();
  const [foreground, setForeground] = useState(
    () => !['background', 'inactive'].includes(AppState.currentState ?? 'active'),
  );
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  return focused && foreground && !reduce;
}
