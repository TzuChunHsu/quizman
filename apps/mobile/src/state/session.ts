import { create } from 'zustand';
import type { Me } from '../lib/types';

export interface Settings {
  bgm?: boolean;
  sfx?: boolean;
  feverSfx?: boolean;
  lockSfx?: boolean;
  volume?: number;
  bgmVolume?: number;
  sfxVolume?: number;
  haptics?: boolean;
  reduceMotion?: boolean;
  lowPowerMode?: boolean;
  hideOthersEffects?: boolean;
  muteEmotes?: boolean;
  theme?: 'system' | 'light' | 'dark';
  textScale?: number;
  leaderboardAlias?: boolean;
  statsVisibility?: 'public' | 'friends' | 'private';
  analyticsConsent?: boolean;
  lowDataMode?: boolean;
  prefetchArt?: boolean;
  pushInvites?: boolean;
  pushDaily?: boolean;
  pushSeason?: boolean;
  pushNews?: boolean;
}

interface SessionState {
  signedIn: boolean;
  me: Me | null;
  settings: Settings;
  setSignedIn(v: boolean): void;
  setMe(me: Me | null): void;
  setSettings(s: Settings): void;
}

export const useSession = create<SessionState>((set) => ({
  signedIn: false,
  me: null,
  settings: {},
  setSignedIn: (signedIn) => set({ signedIn }),
  setMe: (me) => set({ me, settings: (me?.settings ?? {}) as Settings }),
  setSettings: (settings) => set({ settings }),
}));
