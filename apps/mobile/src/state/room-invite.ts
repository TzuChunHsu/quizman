import { create } from 'zustand';
import { inviteKey, readInvites, type RoomInvite } from '../lib/room-invite.logic';

/** Invitations to friends' rooms, as the last presence answer brought them. Memory only. */
export const useRoomInvites = create<{
  invites: RoomInvite[];
  answered: ReadonlySet<string>;
  /** rises when a friendship or request may have changed, so that the next heartbeat goes out at once */
  wake: number;
  take(raw: unknown): void;
  answer(i: RoomInvite): void;
  stir(): void;
  reset(): void;
}>((set) => ({
  invites: [],
  answered: new Set(),
  wake: 0,
  take: (raw) => set({ invites: readInvites(raw) }),
  answer: (i) => set((x) => ({ answered: new Set([...x.answered, inviteKey(i)]) })),
  stir: () => set((x) => ({ wake: x.wake + 1 })),
  reset: () => set({ invites: [], answered: new Set() }),
}));
