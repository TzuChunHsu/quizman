/** The match a player was in when the app was closed, so a cold start can go back to it. Pure, unit-tested. */
export interface SavedMatch {
  userId: string;
  roomId: string;
  kind: 'ROOM' | 'RANKED';
  url: string;
  code?: string;
  inviteUrl?: string;
  at: number;
}

/** Longer than any lobby or game; the server decides whether the seat is still there. */
export const SAVED_MATCH_MS = 60 * 60_000;

export function readSavedMatch(raw: string | null, userId: string, now: number): SavedMatch | null {
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as Partial<SavedMatch> | null;
    if (
      !m ||
      m.userId !== userId ||
      typeof m.roomId !== 'string' ||
      typeof m.url !== 'string' ||
      (m.kind !== 'ROOM' && m.kind !== 'RANKED') ||
      typeof m.at !== 'number' ||
      now - m.at > SAVED_MATCH_MS ||
      now < m.at - 60_000
    )
      return null;
    return m as SavedMatch;
  } catch {
    return null;
  }
}
