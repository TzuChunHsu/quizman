import { create } from 'zustand';

/** In memory only, so the guest link reminder comes back on the next launch. */
export const useLinkReminder = create<{ dismissed: boolean; dismiss(): void }>((set) => ({
  dismissed: false,
  dismiss: () => set({ dismissed: true }),
}));
