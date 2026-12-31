import { create } from 'zustand';

/** The settings a room has now, in the shape the lobby shows them. */
export interface RoomNow {
  mode?: string;
  answerMode?: 'MULTIPLE_CHOICE' | 'TEXT_ENTRY';
  topicIds?: string[];
  questionCount?: number;
  timeLimitMs?: number;
  maxPlayers?: number;
  comboClimax?: boolean;
  finalBonusEnabled?: boolean;
  survival?: {
    categoryId: string;
    outcome: 'FIRST_OUT' | 'LAST_SURVIVOR';
    turnSeconds: number;
    validationMode?: string;
    customCategory?: { title: string; rules?: string };
  };
}

/** The room whose host opened 更改設定: the settings page starts from it instead of from a new room. Memory only. */
export const useRoomEdit = create<{
  room: { roomId: string; players: number; settings: RoomNow } | null;
  set(room: { roomId: string; players: number; settings: RoomNow } | null): void;
}>((set) => ({ room: null, set: (room) => set({ room }) }));
