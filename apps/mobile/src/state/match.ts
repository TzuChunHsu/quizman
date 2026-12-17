import { create } from 'zustand';
import type { PendingInvite } from '../lib/invite.logic';

export interface MatchTicket {
  roomId: string;
  url: string;
  ticket: string;
  code?: string;
  inviteUrl?: string;
}

/** Ticket handed from the REST call (create/join/MATCH_FOUND) to the match screen; kept in memory only. */
export const useMatchTicket = create<{ t: MatchTicket | null; set(t: MatchTicket | null): void }>((set) => ({
  t: null,
  set: (t) => set({ t }),
}));

/** An invite opened while signed out, replayed once after sign-in (see lib/invite.logic). Memory only. */
export const usePendingInvite = create<{ p: PendingInvite | null; set(p: PendingInvite | null): void }>((set) => ({
  p: null,
  set: (p) => set({ p }),
}));
