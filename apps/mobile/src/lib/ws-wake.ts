/** Wakes the screen's match socket when the app returns to the foreground (see MatchSocket.wake). */
import { type RefObject, useEffect } from 'react';
import { AppState } from 'react-native';
import type { MatchSocket } from './ws';

export function useSocketWake(sock: RefObject<MatchSocket | null>): void {
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sock.current?.wake();
    });
    return () => sub.remove();
  }, [sock]);
}
