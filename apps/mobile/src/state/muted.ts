import { create } from 'zustand';

/** Opponents whose emotes this player muted (kept for the app session; local only). */
interface MutedState {
  ids: ReadonlySet<string>;
  toggle(userId: string): void;
}

export const useMuted = create<MutedState>((set) => ({
  ids: new Set(),
  toggle: (userId) =>
    set((s) => {
      const next = new Set(s.ids);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return { ids: next };
    }),
}));
