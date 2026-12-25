import { create } from 'zustand';
import type { PendingInvite } from '../lib/invite.logic';
import type { PendingFriendCode } from '../lib/social.logic';

export interface MatchTicket {
  roomId: string;
  kind: 'ROOM' | 'RANKED';
  url: string;
  ticket: string;
  code?: string;
  inviteUrl?: string;
  /** what the queue page was showing, so that it can go on until the rival is in; not part of the wire contract */
  queue?: { mode: string; caption: string };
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

/** A friend code from /f/CODE or the welcome 推薦邀請碼 field, opened after sign-in (lib/social.logic). Memory only. */
export const usePendingFriendCode = create<{ p: PendingFriendCode | null; set(p: PendingFriendCode | null): void }>(
  (set) => ({
    p: null,
    set: (p) => set({ p }),
  }),
);
