import { create } from 'zustand';

/** Why the app went back to the welcome page after a sign-in to a deleted account; shown there until the next try. */
export const useDeletedAccount = create<{ text: string | null; set(text: string | null): void }>((set) => ({
  text: null,
  set: (text) => set({ text }),
}));
