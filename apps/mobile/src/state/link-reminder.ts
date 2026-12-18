import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

const LAST_DISMISSED_KEY = 'quizman.linkReminder.lastDismissedAt';

/**
 * `dismissed` lives in memory only, so the guest link reminder comes back on the next launch. `lastDismissedAt` is
 * kept on the device and only matters when the published config asks for a gap (auth.linkReminder.minHoursBetween).
 */
export const useLinkReminder = create<{
  dismissed: boolean;
  lastDismissedAt: number | null;
  loaded: boolean;
  load(): Promise<void>;
  dismiss(): void;
}>((set) => ({
  dismissed: false,
  lastDismissedAt: null,
  loaded: false,
  load: async () => {
    let at: number | null = null;
    try {
      const raw = await AsyncStorage.getItem(LAST_DISMISSED_KEY);
      const n = raw === null ? NaN : Number(raw);
      at = Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      at = null;
    }
    set({ lastDismissedAt: at, loaded: true });
  },
  dismiss: () => {
    const now = Date.now();
    set({ dismissed: true, lastDismissedAt: now });
    void AsyncStorage.setItem(LAST_DISMISSED_KEY, String(now)).catch(() => undefined);
  },
}));
