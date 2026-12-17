/**
 * V7 §13 HUD resource feedback. A screen that just received a server grant calls `announceGain` with the ledger or
 * grant id; the HUD shows "+N" once. Refetches, app resumes and account switches never announce anything, and the
 * same id is only accepted once per player, so nothing replays.
 */
import { create } from 'zustand';
import { acceptGain, gainKey, type GainEvent } from '../lib/experience';
import { useSession } from './session';

interface FeedbackState {
  seen: Set<string>;
  pending: GainEvent[];
  announce(e: GainEvent): void;
  take(kind: GainEvent['kind']): GainEvent | undefined;
  reset(): void;
}

export const useFeedback = create<FeedbackState>((set, get) => ({
  seen: new Set(),
  pending: [],
  announce(e) {
    const me = useSession.getState().me?.userId;
    if (!acceptGain(get().seen, me, e)) return;
    const seen = new Set(get().seen);
    seen.add(gainKey(e));
    // keep the memory small: the newest 200 ids are enough to stop any replay within a session
    while (seen.size > 200) seen.delete(seen.values().next().value as string);
    set({ seen, pending: [...get().pending, e].slice(-10) });
  },
  take(kind) {
    const e = get().pending.find((p) => p.kind === kind);
    if (e) set({ pending: get().pending.filter((p) => p !== e) });
    return e;
  },
  reset() {
    set({ pending: [] });
  },
}));

/** Account switch or sign-out: drop anything not yet shown so another player never sees it. */
// (optional call: unit tests replace the session store with a plain mock)
useSession.subscribe?.((s, prev) => {
  if (s.me?.userId !== prev.me?.userId) useFeedback.getState().reset();
});

/** Convenience for grant results: one call per resource that went up. */
export function announceGain(e: GainEvent) {
  useFeedback.getState().announce(e);
}
