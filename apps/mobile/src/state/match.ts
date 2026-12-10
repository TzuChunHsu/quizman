import { create } from 'zustand';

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
