import { create } from 'zustand';
import { FALLBACK_DISPLAY, mergeDisplayConfig, type DisplayConfig } from '../lib/remote-config.logic';

interface DisplayState {
  display: DisplayConfig;
  setFromServer(raw: unknown): void;
}

/** Display labels from the published config; starts with the bundled v1.5 defaults. */
export const useDisplay = create<DisplayState>((set) => ({
  display: FALLBACK_DISPLAY,
  setFromServer: (raw) => set({ display: mergeDisplayConfig(raw) }),
}));
