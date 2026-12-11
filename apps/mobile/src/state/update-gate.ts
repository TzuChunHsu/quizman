import { create } from 'zustand';
import type { UpdateGate } from '../lib/service-gate.logic';

/** Set once the app learns it is too old (published config or a CLIENT_TOO_OLD answer); cleared only by an update. */
interface UpdateGateState {
  gate: UpdateGate | null;
  set(g: UpdateGate | null): void;
}

export const useUpdateGate = create<UpdateGateState>((set) => ({
  gate: null,
  set: (g) => set((s) => (g ? { gate: g } : s)),
}));
