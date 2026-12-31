import { create } from 'zustand';
import type { DeletedAccount } from '../lib/deleted-account.logic';

interface State {
  /** a line on the welcome page about a deleted account, until the next try to sign in */
  note: { kind: 'info' | 'error'; text: string } | null;
  /** the player signed in to a deleted account that can still be restored (components/RestoreAccount.tsx) */
  offer: DeletedAccount | null;
  setNote(note: State['note']): void;
  setOffer(offer: DeletedAccount | null): void;
}

export const useDeletedAccount = create<State>((set) => ({
  note: null,
  offer: null,
  setNote: (note) => set({ note }),
  setOffer: (offer) => set({ offer }),
}));
